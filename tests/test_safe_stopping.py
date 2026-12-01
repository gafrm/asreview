"""Boundary tests for the study's conjunction and phase-local counters."""

import pandas as pd
import pytest

from asreview.models.stoppers import NConsecutiveIrrelevant
from asreview.webapp._safe_stopping import evaluate
from asreview.webapp._safe_stopping import validate_parameters


def state(total=1000, phase="primary"):
    return {
        "phase": phase,
        "model": "elas_u4",
        "generation": "test",
        "ready": True,
        "total": total,
        "sample_target": 200,
        "sample_ids": list(range(200)),
        "phase_start_ids": list(range(200)),
        "key_record_ids": [0],
        "events": [],
    }


def labels(n=300, sample_relevant=10):
    return pd.DataFrame(
        {
            "record_id": range(n),
            "label": [1] * sample_relevant + [0] * (n - sample_relevant),
        }
    )


@pytest.mark.parametrize("n,stops", [(299, False), (300, True), (301, True)])
def test_exact_consecutive_boundary(n, stops):
    status = evaluate(state(), labels(n))
    assert status["stop"] is stops
    assert status["value"] == n - 200


@pytest.mark.parametrize("missing", ["keys", "estimate", "fraction", "streak"])
def test_every_condition_is_required(missing):
    config, data = state(), labels()
    if missing == "keys":
        config["key_record_ids"] = [999]
    elif missing == "estimate":
        data = labels(sample_relevant=100)
    elif missing == "fraction":
        config["total"] = 10000
        data = labels(sample_relevant=1)
    else:
        data.loc[250, "label"] = 1
    status = evaluate(config, data)
    assert not status["stop"]
    assert not next(check for check in status["checks"] if check["id"] == missing)[
        "met"
    ]


def test_inclusion_and_correction_recalculate_streak():
    data = labels(350)
    assert evaluate(state(), data)["stop"]
    data.loc[299, "label"] = 1
    status = evaluate(state(), data)
    assert status["value"] == 50
    assert not status["stop"]
    data.loc[299, "label"] = 0
    assert evaluate(state(), data)["stop"]


def test_secondary_has_fresh_counter_and_detects_primary_corrections():
    config = state(phase="secondary")
    config.update(
        primary_start_ids=list(range(200)),
        primary_stop_ids=list(range(300)),
        phase_start_ids=list(range(300)),
    )
    assert evaluate(config, labels(300))["value"] == 0
    assert not evaluate(config, labels(399))["stop"]
    assert evaluate(config, labels(400))["stop"]
    data = labels(400)
    data.loc[299, "label"] = 1
    status = evaluate(config, data)
    assert status["primary_invalidated"]
    assert status["blocked"]
    assert not status["stop"]


def test_rounding_and_sample_corrections():
    config = state(total=1001)
    data = labels(sample_relevant=1)
    status = evaluate(config, data)
    assert status["checks"][1]["target"] == 11
    assert status["checks"][2]["target"] == 101
    data.loc[0, "label"] = 0
    status = evaluate(config, data)
    assert status["blocked"]
    assert not status["stop"]


def test_exhaustion_is_not_a_successful_safe_stop():
    config = state(total=300)
    config["key_record_ids"] = [299]
    status = evaluate(config, labels())
    assert status["exhausted"]
    assert status["paused"]
    assert not status["stop"]


def test_legacy_stopper_also_stops_at_exactly_n():
    stopper = NConsecutiveIrrelevant(100)
    assert not stopper.stop(pd.DataFrame({"label": [0] * 99}), range(1000))
    assert stopper.stop(pd.DataFrame({"label": [0] * 100}), range(1000))


def test_custom_thresholds_and_phase_boundaries():
    config = state(total=1000)
    config["parameters"] = {
        "primary_exclusions": 20,
        "secondary_exclusions": 5,
        "estimate_multiplier": 3,
        "screened_percent": 22,
    }
    status = evaluate(config, labels(219))
    assert not status["stop"]
    assert status["checks"][1]["target"] == 150
    assert status["checks"][2]["target"] == 220
    assert status["checks"][3]["target"] == 20
    assert evaluate(config, labels(220))["stop"]
    config.update(
        phase="secondary",
        primary_start_ids=list(range(200)),
        primary_stop_ids=list(range(220)),
        phase_start_ids=list(range(220)),
    )
    assert not evaluate(config, labels(224))["stop"]
    assert evaluate(config, labels(225))["stop"]
    data = labels(225)
    data.loc[219, "label"] = 1
    assert evaluate(config, data)["primary_invalidated"]


@pytest.mark.parametrize(
    "parameters",
    [
        None,
        {"sample_minimum": 0},
        {"sample_percent": 101},
        {"screened_percent": -1},
        {"estimate_multiplier": 1.5},
        {"primary_exclusions": True},
        {"secondary_exclusions": "100"},
        {"unknown": 1},
    ],
)
def test_invalid_parameters(parameters):
    with pytest.raises(ValueError):
        validate_parameters(parameters)


def test_partial_parameters_keep_legacy_defaults():
    params = validate_parameters({"secondary_exclusions": 25})
    assert params["secondary_exclusions"] == 25
    assert params["primary_exclusions"] == 100
    assert params["sample_minimum"] == 200


def test_configurable_model_pair():
    from asreview.webapp import _safe_stopping as safe
    assert safe.models_for({}) == {"primary": "elas_u4", "secondary": "elas_l2"}
    assert safe.models_for({"models": {"primary": "elas_h3", "secondary": "elas_u4"}}) == {"primary": "elas_h3", "secondary": "elas_u4"}
    for models in ({"primary": "unknown"}, {"primary": "elas_l2"}, {"other": "elas_u4"}, {"primary": 3}):
        with pytest.raises(ValueError):
            safe.validate_models(models)


def test_fixed_stratified_sample_excludes_nonrandom_labels():
    from asreview.webapp import _safe_stopping as safe
    config = state(total=1000, phase="random")
    config.update(
        model="random", sample_target=4, sample_ids=[0, 1, 2, 3],
        phase_start_ids=[], primary_model="elas_h3", secondary_model="elas_u4",
        sample_strata={"original": {"population": 900, "ids": [0, 1]},
                       "supplement": {"population": 100, "ids": [2, 3]}},
    )
    data = pd.DataFrame({"record_id": [0, 1, 2, 4, 5], "label": [1, 0, 0, 1, 1]})
    status = safe.evaluate(config, data)
    assert status["screened"] == 5
    assert status["sample_count"] == 3
    assert status["sample_relevant"] == 1
    assert status["estimated_relevant"] is None
    assert status["models"] == {"primary": "elas_h3", "secondary": "elas_u4"}
    assert not safe.calibration_complete(config, data)
    data.loc[len(data)] = [3, 0]
    assert safe.calibration_complete(config, data)
    status = safe.evaluate(config, data)
    assert status["estimated_relevant"] == 450
    assert status["checks"][1]["target"] == 900

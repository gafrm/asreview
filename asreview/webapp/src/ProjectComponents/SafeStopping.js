import React from "react";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "react-query";
import { ProjectAPI } from "api";
import CheckCircleOutline from "@mui/icons-material/CheckCircleOutline";
import RadioButtonUnchecked from "@mui/icons-material/RadioButtonUnchecked";
import SeedImport from "./SeedImport";

const modelLabel = (name) => name?.replace("elas_", "ELAS ") || "";
const defaultModels = { primary: "elas_u4", secondary: "elas_l2" };
const modelOptions = ["elas_u3", "elas_u4", "elas_u5", "elas_l2", "elas_l3", "elas_h3", "elas_h4"];
const selectedModel = (status, phase) => modelLabel(status.models?.[phase] || defaultModels[phase]);
const phaseName = (status) => status.phase === "random" ? "Random sample" :
  (status.phase === "primary" ? "Primary screening" : "Second-model check") +
  " · " + (modelLabel(status.model) || selectedModel(status, status.phase));

const criterionLabels = {
  keys: "Key studies",
  estimate: "Screened: 2× estimate",
  fraction: "Screened: 10%",
  streak: "Consecutive exclusions",
};

const defaultParameters = {
  sample_minimum: 200,
  sample_percent: 1,
  estimate_multiplier: 2,
  screened_percent: 10,
  primary_exclusions: 100,
  secondary_exclusions: 100,
};

const parameterFields = [
  ["sample_minimum", "Minimum random sample records"],
  ["sample_percent", "Random sample percentage"],
  ["estimate_multiplier", "Estimated relevant total multiplier"],
  ["screened_percent", "Minimum percentage screened"],
  ["primary_exclusions", "Primary consecutive exclusions"],
  ["secondary_exclusions", "Secondary consecutive exclusions"],
];

const validParameter = (key, value) =>
  Number.isSafeInteger(Number(value)) &&
  Number(value) >= 1 &&
  (!key.endsWith("_percent") || Number(value) <= 100);

const refreshQueries = (client, project_id) => {
  [
    "fetchStopping",
    "fetchRecord",
    "fetchProjectStatus",
    "fetchLearner",
    "fetchProject",
    "fetchProjects",
  ].forEach((name) => client.invalidateQueries([name]));
};

export const SafeSetup = ({ project_id, onStarted, onBusy }) => {
  const client = useQueryClient();
  const [parameters, setParameters] = React.useState(defaultParameters);
  const [models, setModels] = React.useState(defaultModels);
  const validParameters = parameterFields.every(([key]) =>
    validParameter(key, parameters[key]),
  );
  const [keyword, setKeyword] = React.useState("");
  const [keys, setKeys] = React.useState([]);
  const [noKeys, setNoKeys] = React.useState(false);
  const [seedImport, setSeedImport] = React.useState(null);
  const [importBusy, setImportBusy] = React.useState(false);
  const importedKeys =
    seedImport?.rows.filter((row) => row.selected).map((row) => row.selected) ||
    [];
  const allKeys = Array.from(
    new Map(
      [...keys, ...importedKeys].map((record) => [record.record_id, record]),
    ).values(),
  );
  const unresolvedImport = seedImport?.rows.some(
    (row) => !row.selected && !row.not_present,
  );
  const { data: matches, isLoading } = useQuery(
    ["fetchPriorSearch", { project_id, keyword }],
    ProjectAPI.fetchPriorSearch,
    { enabled: keyword.length >= 2, refetchOnWindowFocus: false },
  );
  const configure = useMutation(async (payload) => {
    const status = await ProjectAPI.configureSafe(payload);
    if (status?.id !== "safe" || status.phase !== "random" ||
        status.model !== "random" || status.screened !== 0 ||
        !status.ready || status.paused) {
      throw new Error("SAFE random calibration was not confirmed by the server. Do not start standard screening.");
    }
    return status;
  }, {
    onSuccess: () => {
      refreshQueries(client, project_id);
      onStarted();
    },
  });
  React.useEffect(() => {
    onBusy?.(configure.isLoading || importBusy);
    return () => onBusy?.(false);
  }, [configure.isLoading, importBusy, onBusy]);
  return (
    <Card variant="outlined" sx={{ my: 3 }}>
      <CardContent>
        <Stack spacing={2}>
          <Typography variant="h6">SAFE automatic stopping</Typography>
          <Typography variant="body2">
            Configure the thresholds before screening. The random sample uses
            the larger of the minimum count and percentage (capped at the dataset
            size), and continues until both relevance classes are present.
            The primary model requires all four criteria, including all selected
            key studies marked relevant. The secondary model uses a fresh exclusion counter.
            Parameters are locked when screening starts.
          </Typography>
          <Typography variant="body2">
            Enable this before adding prior knowledge or screening. Select the
            predefined key studies present in this dataset, using an imported
            list or the search field below; selecting a study does not label it.
            Duplicate groups count as one screening unit.
          </Typography>
          {["primary", "secondary"].map((phase) => (
            <TextField select key={phase} label={phase === "primary" ? "Primary model" : "Secondary model"}
              value={models[phase]} disabled={configure.isLoading}
              onChange={(event) => setModels((previous) => ({ ...previous, [phase]: event.target.value }))}>
              {modelOptions.map((name) => <MenuItem key={name} value={name}>{modelLabel(name)}</MenuItem>)}
            </TextField>
          ))}
          {models.primary === models.secondary && <Alert severity="error">Select two distinct models.</Alert>}
          {parameterFields.map(([key, label]) => (
            <TextField
              key={key}
              label={label}
              type="number"
              value={parameters[key]}
              disabled={configure.isLoading}
              error={!validParameter(key, parameters[key])}
              inputProps={{
                min: 1,
                step: 1,
                ...(key.endsWith("_percent") ? { max: 100 } : {}),
              }}
              onChange={(event) =>
                setParameters((previous) => ({
                  ...previous,
                  [key]: event.target.value,
                }))
              }
            />
          ))}
          <Button
            disabled={configure.isLoading}
            onClick={() => setParameters(defaultParameters)}
          >
            Restore default thresholds
          </Button>
          <SeedImport
            project_id={project_id}
            value={seedImport}
            onChange={(report) => {
              setSeedImport(report);
              if (report) setNoKeys(false);
            }}
            onBusy={setImportBusy}
            disabled={configure.isLoading}
          />
          <Autocomplete
            multiple
            options={matches?.result || []}
            value={keys}
            disabled={noKeys || configure.isLoading || importBusy}
            loading={isLoading && keyword.length >= 2}
            filterOptions={(options) => options}
            isOptionEqualToValue={(a, b) => a.record_id === b.record_id}
            getOptionLabel={(record) =>
              record.title || `Record ${record.record_id}`
            }
            onInputChange={(_, value) => setKeyword(value)}
            onChange={(_, value) => setKeys(value)}
            renderInput={(params) => (
              <TextField {...params} label="Search and select key studies" />
            )}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={noKeys}
                disabled={
                  configure.isLoading ||
                  importBusy ||
                  importedKeys.length > 0 ||
                  unresolvedImport
                }
                onChange={(event) => {
                  setNoKeys(event.target.checked);
                  setKeys([]);
                }}
              />
            }
            label="No predefined key studies are present in this dataset"
          />
          <Typography variant="body2">
            {allKeys.length} records selected as key studies. Duplicate groups
            count once.
          </Typography>
          {configure.isError && (
            <Alert severity="error">{configure.error?.message}</Alert>
          )}
          <Button
            variant="contained"
            disabled={
              configure.isLoading ||
              importBusy ||
              unresolvedImport ||
              !validParameters ||
              models.primary === models.secondary ||
              (!noKeys && allKeys.length === 0)
            }
            onClick={() =>
              configure.mutate({
                project_id,
                key_record_ids: allKeys.map((key) => key.record_id),
                no_key_studies: noKeys,
                models,
                parameters: Object.fromEntries(
                  Object.entries(parameters).map(([key, value]) => [key, Number(value)]),
                ),
                ...(seedImport && {
                  seed_import: {
                    filename: seedImport.filename,
                    entries: seedImport.rows.map((row) => ({
                      doi: row.doi,
                      title: row.title,
                      authors: row.authors,
                      year: row.year,
                      record_id: row.selected?.record_id ?? null,
                      not_present: row.not_present,
                    })),
                  },
                }),
              })
            }
          >
            Start SAFE screening
          </Button>
          <Typography variant="caption">
            Semantic ELAS models need the asreview-dory extension and a model
            download. Independent quality-control screening is a separate step.
          </Typography>
        </Stack>
      </CardContent>
    </Card>
  );
};

export const SafeProgress = ({ status }) => (
  <Stack spacing={1}>
    <Typography variant="subtitle1">{phaseName(status)}</Typography>
    <Typography variant="body2">
      {status.screened} / {status.total} screening units labeled
    </Typography>
    <Typography variant="body2">
      Random sample: {status.sample_count} / {status.sample_target} minimum;{" "}
      {status.sample_relevant} relevant.
      {status.estimated_relevant != null &&
        ` Estimated relevant total: ${status.estimated_relevant.toFixed(1)}.`}
    </Typography>
    {status.phase === "random" ? (
      <Typography variant="body2">
        AI ranking begins after the minimum sample and both label classes are
        available. No stopping decisions are made from the sample alone.
      </Typography>
    ) : (
      <Box component="ul" sx={{ pl: 2.5, my: 0 }}>
        {status.checks.map((check) => (
          <Typography component="li" variant="body2" key={check.id}>
            {check.met ? "Met" : "Pending"}: {check.label} — {check.value}
            {check.target != null ? ` / ${check.target}` : " / pending sample"}
          </Typography>
        ))}
      </Box>
    )}
  </Stack>
);

const SafeStopping = ({
  project_id,
  status: providedStatus,
  trainingError,
  compact = false,
}) => {
  const client = useQueryClient();
  const [showDetails, setShowDetails] = React.useState(false);
  const [amendment, setAmendment] = React.useState(null);
  const [reason, setReason] = React.useState("");
  const [confirmAmendment, setConfirmAmendment] = React.useState(false);
  const amend = useMutation(ProjectAPI.amendSafeModels || (() => Promise.reject(new Error("Model amendment unavailable"))), {
    onSuccess: () => {
      setAmendment(null);
      setReason("");
      setConfirmAmendment(false);
      refreshQueries(client, project_id);
    },
  });
  const { data } = useQuery(
    ["fetchStopping", { project_id }],
    ProjectAPI.fetchStopping,
    { refetchOnWindowFocus: true },
  );
  const status = providedStatus || data;
  const transition = useMutation(ProjectAPI.transitionSafe, {
    onSuccess: () => refreshQueries(client, project_id),
  });
  if (status?.id !== "safe") return null;
  const actionButton = (action, label) => (
    <Button
      variant="contained"
      disabled={transition.isLoading}
      onClick={() => transition.mutate({ project_id, action })}
    >
      {label}
    </Button>
  );
  return (
    <Card variant="outlined" sx={{ my: 2 }} aria-label="SAFE stopping status">
      <CardContent>
        <Stack spacing={2}>
          <Typography variant="h6">
            SAFE {status.paused ? "· Screening paused" : status.phase === "random" ? "· Random calibration" : "automatic stopping"}
          </Typography>
          {status.phase === "random" && (
            <Alert severity="info">
              Random calibration: {status.sample_count} / {status.sample_target}.
              Active learning is disabled during this phase.
            </Alert>
          )}
          {status.phase === "random" && !status.paused && (
            <Stack spacing={1}>
              <Typography variant="body2">
                Planned models: {selectedModel(status, "primary")} → {selectedModel(status, "secondary")}
              </Typography>
              {!amendment ? (
                <Button size="small" onClick={() => {
                  amend.reset();
                  setAmendment({ ...(status.models || defaultModels) });
                }}>Amend model configuration</Button>
              ) : (
                <>
                  <Alert severity="warning">
                    Only the future model pair changes. All random screening decisions,
                    sample order, key studies and thresholds are preserved.
                    The amendment is recorded permanently in the audit history.
                  </Alert>
                  {["primary", "secondary"].map((phase) => (
                    <TextField select key={phase} label={phase === "primary" ? "Primary model" : "Secondary model"}
                      value={amendment[phase]} disabled={amend.isLoading}
                      onChange={(event) => setAmendment((previous) => ({ ...previous, [phase]: event.target.value }))}>
                      {modelOptions.map((name) => <MenuItem key={name} value={name}>{modelLabel(name)}</MenuItem>)}
                    </TextField>
                  ))}
                  <TextField label="Reason for model amendment" multiline value={reason}
                    disabled={amend.isLoading} onChange={(event) => setReason(event.target.value)}
                    inputProps={{ maxLength: 2000 }} />
                  <FormControlLabel label="I confirm this protocol amendment"
                    control={<Checkbox checked={confirmAmendment} disabled={amend.isLoading}
                      onChange={(event) => setConfirmAmendment(event.target.checked)} />} />
                  {amend.isError && <Alert severity="error">{amend.error?.message}</Alert>}
                  <Button variant="contained" disabled={amend.isLoading || !confirmAmendment || !reason.trim() ||
                    amendment.primary === amendment.secondary ||
                    (amendment.primary === (status.models || defaultModels).primary &&
                     amendment.secondary === (status.models || defaultModels).secondary)}
                    onClick={() => amend.mutate({ project_id, models: amendment, reason, confirm: true })}>
                    Save model amendment
                  </Button>
                  <Button disabled={amend.isLoading} onClick={() => {
                    setAmendment(null); setReason(""); setConfirmAmendment(false);
                  }}>Cancel amendment</Button>
                </>
              )}
            </Stack>
          )}
          {status.phase !== "random" && (
            <Stack
              direction="row"
              useFlexGap
              flexWrap="wrap"
              spacing={1}
              aria-label="Stopping conditions tracker"
            >
              {status.checks.map((check) => (
                <Chip
                  key={check.id}
                  icon={
                    check.met ? (
                      <CheckCircleOutline />
                    ) : (
                      <RadioButtonUnchecked />
                    )
                  }
                  color={check.met ? "success" : "default"}
                  variant={check.met ? "filled" : "outlined"}
                  label={`${check.met ? "Met" : "Pending"}: ${check.id === "estimate" && status.parameters ? `Screened: ${status.parameters.estimate_multiplier}× estimate` : check.id === "fraction" && status.parameters ? `Screened: ${status.parameters.screened_percent}%` : criterionLabels[check.id]} ${check.value}/${check.target ?? "—"}`}
                />
              ))}
            </Stack>
          )}
          {compact && !showDetails ? (
            <Typography variant="body2">
              {phaseName(status)} —{" "}
              {status.phase === "random"
                ? `${status.sample_count} / ${status.sample_target} minimum sample`
                : `${status.value} / ${status.params?.n ?? status.checks.find((check) => check.id === "streak")?.target ?? 100} consecutive exclusions; all conditions required`}
            </Typography>
          ) : (
            <SafeProgress status={status} />
          )}
          {compact && (
            <Button size="small" onClick={() => setShowDetails(!showDetails)}>
              {showDetails ? "Hide criteria" : "Show criteria"}
            </Button>
          )}
          {status.exhausted ? (
            <Alert severity="info">
              All screening units have been labeled. This is dataset exhaustion,
              not confirmation that every stopping condition was met. Continue
              with the protocol's independent quality-control review.
            </Alert>
          ) : status.blocked ? (
            <Alert severity="warning">
              A corrected decision invalidated the random sample or the primary
              stopping decision. Check the changed labels before continuing.
            </Alert>
          ) : status.stop ? (
            <Alert severity="success">
              {status.phase === "primary"
                ? `All four primary conditions are met. Continue with ${selectedModel(status, "secondary")} to check the remaining records.`
                : "The second-model check is complete. Export the project and perform the independent quality-control review before declaring screening complete."}
            </Alert>
          ) : !status.ready ? (
            <>
              <Alert severity="info">
                Preparing the{" "}
                {modelLabel(status.model)} ranking.
                Screening resumes when this model is ready.
              </Alert>
              {!trainingError && (
                <LinearProgress aria-label="Preparing SAFE model" />
              )}
            </>
          ) : null}
          {trainingError && (
            <Alert severity="error">
              {typeof trainingError === "string"
                ? trainingError
                : trainingError.message ||
                  "Model training failed. Check the server log and retry."}
            </Alert>
          )}
          {transition.isError && (
            <Alert severity="error">{transition.error?.message}</Alert>
          )}
          {status.phase === "primary" &&
            status.stop &&
            !status.exhausted &&
            actionButton("secondary", `Start ${selectedModel(status, "secondary")} check`)}
          {status.primary_invalidated &&
            !status.exhausted &&
            actionButton(
              "reopen_primary",
              `Return to ${selectedModel(status, "primary")} with a fresh counter`,
            )}
          {(!status.ready || trainingError) &&
            !status.paused &&
            actionButton("retry", "Retry model training")}
        </Stack>
      </CardContent>
    </Card>
  );
};

export default SafeStopping;

param(
    [Parameter(Mandatory)][string]$CorpusDirectory,
    [Parameter(Mandatory)][string]$BaseModel,
    [Parameter(Mandatory)][string]$KitDirectory,
    [Parameter(Mandatory)][string]$PythonExecutable,
    [ValidateRange(1, 8)][int]$BatchSize = 4,
    [ValidateRange(1, 8)][int]$GradAccum = 2,
    [ValidateRange(1, 8)][int]$EvalBatchSize = 4,
    [ValidateRange(1, 8)][int]$Epochs = 4,
    [double]$LearningRate = 0.00035,
    [string]$InitialCheckpoint,
    [string]$InitialSHA256
)

$ErrorActionPreference = 'Stop'
$corpus = (Resolve-Path -LiteralPath $CorpusDirectory).Path
$base = (Resolve-Path -LiteralPath $BaseModel).Path
$kit = (Resolve-Path -LiteralPath $KitDirectory).Path
$python = (Resolve-Path -LiteralPath $PythonExecutable).Path
$manifest = Get-Content -LiteralPath (Join-Path $corpus 'manifest.json') -Raw | ConvertFrom-Json
$family = $manifest.family
if ($family -notin 'QUESTION_ANSWERING','LANGUAGE_TRANSLATION','SENTIMENT_ANALYSIS','TEXT_CLASSIFICATION','ONCHAIN_TX_LOOKUP') { throw 'Unknown family' }
$kitRevision = & git -C $kit rev-parse HEAD
if ($LASTEXITCODE -ne 0 -or $kitRevision -ne '1ed063e2f0066cfaf0e124d66ec6a17b7a6121fd') { throw 'Official training kit revision changed' }
$kitChanges = & git -C $kit status --porcelain
if ($LASTEXITCODE -ne 0 -or $kitChanges) { throw 'Official training kit has uncommitted changes' }
if ((Get-FileHash -LiteralPath (Join-Path $base 'model.safetensors')).Hash -ne '340ac08b74eef0d7bdec2d7981a6a3d4249bf0e6aab60634b72ad02c2b8023a9') {
    throw 'Pinned base model changed'
}
if ($manifest.max_tokens -lt 1 -or $manifest.max_tokens -gt 512) { throw 'Invalid token limit' }
foreach ($split in 'train','validation','holdout') {
    if ((Get-FileHash -LiteralPath (Join-Path $corpus "$split.jsonl")).Hash -ne $manifest.splits.$split.sha256) {
        throw "Frozen split changed: $split"
    }
}
if ((Get-FileHash -LiteralPath (Join-Path $base 'tokenizer.json')).Hash -ne $manifest.tokenizer_sha256) {
    throw 'Pinned tokenizer changed'
}
$run = Join-Path $corpus 'pilot'
if (Test-Path -LiteralPath $run) { throw 'Run exists. Use a new verified corpus directory for a separate attempt.' }
$lr = $LearningRate.ToString([Globalization.CultureInfo]::InvariantCulture)
$trainer = @('-m', 'float_runtime.train_adapter')
if ($InitialCheckpoint) {
    if ($family -ne 'QUESTION_ANSWERING' -or $InitialSHA256 -notmatch '^[a-fA-F0-9]{64}$') {
        throw 'A warm-start run needs QA and the exact checkpoint SHA-256'
    }
    $initial = (Resolve-Path -LiteralPath $InitialCheckpoint).Path
    $trainer = @((Join-Path $PSScriptRoot 'train-from-qa-checkpoint.py'), '--initial-checkpoint', $initial, '--initial-sha256', $InitialSHA256)
}

Push-Location $kit
try {
    & $python -u @trainer --intent $family --base-model $base `
        --data "$corpus/train.jsonl" --val-data "$corpus/validation.jsonl" --test-data "$corpus/holdout.jsonl" `
        --out $run --epochs $Epochs --max-length $manifest.max_tokens --batch-size $BatchSize `
        --grad-accum $GradAccum --lora-rank 8 --lora-alpha 32 --eval-batch $EvalBatchSize --lr $lr --gate-min-acc 0.70
    exit $LASTEXITCODE
} finally {
    Pop-Location
}

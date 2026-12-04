param(
    [Parameter(Mandatory)][string]$CorpusDirectory,
    [Parameter(Mandatory)][string]$KitDirectory,
    [Parameter(Mandatory)][string]$PythonExecutable,
    [Parameter(Mandatory)][string]$PythonDependencies,
    [Parameter(Mandatory)][string]$HubCache,
    [ValidateRange(1, 8)][int]$BatchSize = 1,
    [ValidateRange(1, 8)][int]$GradAccum = 4,
    [ValidateRange(1, 8)][int]$EvalBatchSize = 2,
    [ValidateRange(1, 8)][int]$Epochs = 2,
    [double]$LearningRate = 0.00015
)

$ErrorActionPreference = 'Stop'
$corpus = (Resolve-Path -LiteralPath $CorpusDirectory).Path
$kit = (Resolve-Path -LiteralPath $KitDirectory).Path
$python = (Resolve-Path -LiteralPath $PythonExecutable).Path
$dependencies = (Resolve-Path -LiteralPath $PythonDependencies).Path
$cache = (Resolve-Path -LiteralPath $HubCache).Path
$manifest = Get-Content -LiteralPath (Join-Path $corpus 'manifest.json') -Raw | ConvertFrom-Json
if ($manifest.family -notin 'QUESTION_ANSWERING','LANGUAGE_TRANSLATION','SENTIMENT_ANALYSIS','TEXT_CLASSIFICATION','ONCHAIN_TX_LOOKUP') {
    throw 'Unknown evaluator family'
}
if ($manifest.foundation_sha256 -ne '675c4647469e021e184631ad5bf2b68ca518fcdc192100eee439a420a757300c' -or
    $manifest.tokenizer_sha256 -ne '8bfb874b90f3b3ea9481289bf351eef77462f0935f526ea107f53789708cc5d4' -or
    $manifest.max_tokens -lt 1 -or $manifest.max_tokens -gt 512) {
    throw 'Corpus manifest does not match the current MiniCheck foundation'
}
$revision = & git -C $kit rev-parse HEAD
if ($LASTEXITCODE -ne 0 -or $revision -ne 'a2f02cd52bff4e2969d5db01658806a2daa22cf5') { throw 'Pinned MiniCheck kit changed' }
$changes = & git -C $kit status --porcelain
if ($LASTEXITCODE -ne 0 -or $changes) { throw 'The pinned kit working tree must be clean' }
$base = Join-Path $cache 'models--lytang--MiniCheck-DeBERTa-v3-Large/snapshots/2f2d01a54fa022a7ffadb76260e1ea8bc88c82bb'
$baseWeights = Get-FileHash -LiteralPath (Join-Path $base 'pytorch_model.bin')
$tokenizer = Get-FileHash -LiteralPath (Join-Path $base 'tokenizer.json')
if ($baseWeights.Hash -ne '32ced784f4831d5f324a072e43b96d4072cac4bf41042bc42243605ffbbccbdf' -or
    $tokenizer.Hash -ne $manifest.tokenizer_sha256) {
    throw 'The cached MiniCheck weights or tokenizer differ from the published versions'
}
foreach ($split in 'train','validation','holdout') {
    $digest = Get-FileHash -LiteralPath (Join-Path $corpus "$split.jsonl")
    if ($digest.Hash -ne $manifest.splits.$split.sha256) { throw "Frozen split changed: $split" }
}
$run = Join-Path $corpus 'pilot'
if (Test-Path -LiteralPath $run) { throw 'Use a separate frozen corpus directory for each training attempt' }
$lr = $LearningRate.ToString([Globalization.CultureInfo]::InvariantCulture)

$env:PYTHONPATH = $dependencies
$env:HF_HUB_CACHE = $cache
$env:HF_HUB_OFFLINE = '1'
$env:HF_HUB_DISABLE_IMPLICIT_TOKEN = '1'
Push-Location $kit
try {
    & $python -u -m float_runtime.train_adapter --intent $manifest.family `
        --data "$corpus/train.jsonl" --val-data "$corpus/validation.jsonl" --test-data "$corpus/holdout.jsonl" `
        --out $run --epochs $Epochs --max-length $manifest.max_tokens --batch-size $BatchSize `
        --grad-accum $GradAccum --lora-rank 8 --lora-alpha 16 --eval-batch $EvalBatchSize --lr $lr --gate-min-acc 0.70
    exit $LASTEXITCODE
} finally {
    Pop-Location
}

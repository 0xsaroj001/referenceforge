param(
    [Parameter(Mandatory)][string]$Package,
    [Parameter(Mandatory)][string]$FoundationDirectory,
    [Parameter(Mandatory)][string]$Executor,
    [ValidateRange(1, 65535)][int]$ExecutorPort = 8080,
    [ValidateRange(1, 65535)][int]$ProxyPort = 8788
)

$ErrorActionPreference = 'Stop'
if ($ExecutorPort -eq $ProxyPort) { throw 'Use separate ports for the executor and proxy.' }
$artifact = (Resolve-Path -LiteralPath $Package).Path
$foundationDirectoryPath = (Resolve-Path -LiteralPath $FoundationDirectory).Path
$executorPath = (Resolve-Path -LiteralPath $Executor).Path
$graph = Join-Path $foundationDirectoryPath 'foundation_lora_fp32.onnx'
$engine = Join-Path $foundationDirectoryPath 'foundation_engine.wasm'
$graphHash = '0a49b325304bb4cf292e683929689d0457966be264f60bfc94d0072b614bf8e6'
$engineHash = '77643d6e1176ab8744801cef93ccb844d0136ed32b8daa865d541f37d13292de'
if ((Get-FileHash -LiteralPath $graph).Hash -ne $graphHash -or
    (Get-FileHash -LiteralPath $engine).Hash -ne $engineHash) {
    throw 'The Foundation graph or engine does not match the pinned release.'
}

# Test the address before spawning to avoid forwarding to an unrelated listener.
$address = [System.Net.IPAddress]::Loopback
foreach ($port in $ExecutorPort, $ProxyPort) {
    $probe = [System.Net.Sockets.TcpListener]::new($address, $port)
    try { $probe.Start() } finally { $probe.Stop() }
}

$start = [System.Diagnostics.ProcessStartInfo]::new($executorPath)
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
foreach ($item in '--package', $artifact, '--listen', "127.0.0.1:${ExecutorPort}") {
    $start.ArgumentList.Add($item)
}
$start.Environment['FOUNDATION_MODEL_PATH'] = $graph
$start.Environment['FOUNDATION_MODEL_HASH'] = $graphHash
$start.Environment['FOUNDATION_ENGINE_WASM_PATH'] = $engine
$start.Environment['FOUNDATION_ENGINE_WASM_HASH'] = $engineHash

$worker = [System.Diagnostics.Process]::Start($start)
try {
    $deadline = [DateTimeOffset]::UtcNow.AddSeconds(45)
    while ($true) {
        if ($worker.HasExited) { throw 'adapterexec exited before opening its port.' }
        $socket = [System.Net.Sockets.TcpClient]::new()
        try {
            $socket.Connect($address, $ExecutorPort)
            break
        } catch [System.Net.Sockets.SocketException] {
            if ([DateTimeOffset]::UtcNow -ge $deadline) { throw }
        } finally {
            $socket.Dispose()
        }
        Start-Sleep -Milliseconds 200
    }
    node (Join-Path $PSScriptRoot 'serve-judgment-host.mjs') $artifact $ExecutorPort $ProxyPort
    if ($LASTEXITCODE) { throw "Proxy exited with code $LASTEXITCODE." }
} finally {
    if (!$worker.HasExited) {
        $worker.Kill()
        $worker.WaitForExit()
    }
    $worker.Dispose()
}

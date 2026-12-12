# Demo: creates an endpoint, sends a sample webhook and shows where to see it.

param(
    [string]$BaseUrl = "http://localhost:8787",
    [string]$AdminToken = "dev-admin-token"
)

$ErrorActionPreference = "Stop"

function Write-Step($msg) {
    Write-Host ""
    Write-Host "==> $msg" -ForegroundColor Cyan
}

Write-Step "Checking that the stack is reachable at $BaseUrl ..."
try {
    $health = Invoke-RestMethod -Uri "$BaseUrl/healthz" -Method Get -TimeoutSec 5
    if (-not $health.ok) { throw "unexpected /healthz response" }
} catch {
    Write-Host "Could not reach $BaseUrl/healthz. Is the stack running?" -ForegroundColor Red
    Write-Host "Start it with: docker compose up --build   (or npm run dev:api for local dev)" -ForegroundColor Yellow
    exit 1
}
Write-Host "Stack is up."

Write-Step "Creating a demo endpoint ..."
$endpointKey = "demo-" + (Get-Date -Format "yyyyMMdd-HHmmss")
$createBody = @{
    name = "Demo endpoint"
    key  = $endpointKey
} | ConvertTo-Json

$headers = @{
    "authorization" = "Bearer $AdminToken"
    "content-type"  = "application/json"
}

$endpoint = Invoke-RestMethod -Uri "$BaseUrl/api/endpoints" -Method Post -Headers $headers -Body $createBody
Write-Host "Created endpoint '$($endpoint.name)' (id: $($endpoint.id), key: $($endpoint.key))"

$inboxUrl = "$BaseUrl/in/$($endpoint.key)"
Write-Host "Inbox URL: $inboxUrl"

Write-Step "Sending a sample webhook to the inbox ..."
$payload = @{
    hello     = "world"
    sentAt    = (Get-Date).ToString("o")
    source    = "scripts/demo.ps1"
} | ConvertTo-Json

$ingestResponse = Invoke-RestMethod -Uri $inboxUrl -Method Post -Headers @{ "content-type" = "application/json" } -Body $payload
Write-Host "Ingest response: $($ingestResponse | ConvertTo-Json -Compress)"

Write-Step "Done."
Write-Host "Inbox URL:        $inboxUrl"
Write-Host "Open the UI:      $BaseUrl  (enter admin token '$AdminToken' when prompted)"
Write-Host "Endpoint detail:  $BaseUrl -> select '$($endpoint.name)' to see the event"
Write-Host "Inspect via API:  curl -H `"authorization: Bearer $AdminToken`" $BaseUrl/api/endpoints/$($endpoint.id)/events"
Write-Host ""

$ErrorActionPreference = 'Stop'
$bad = 0
foreach ($s in 'postgres','redis') {
  $st = docker inspect --format '{{.State.Health.Status}}' "aico-$s-1"
  Write-Host "$s : $st"; if ($st -ne 'healthy') { $bad = 1 }
}
$ext = docker exec aico-postgres-1 psql -U aico -d aico -tAc "select extname from pg_extension where extname='vector'"
Write-Host "pgvector : $ext"; if ($ext -ne 'vector') { $bad = 1 }
exit $bad

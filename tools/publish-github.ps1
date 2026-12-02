param(
  [string]$Message = "Обновить архив лекций"
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')
Set-Location $root

node tools/build-site.mjs

if (-not (Test-Path '.git')) {
  throw 'Git repository not found. Run git init and add remote origin first.'
}

$git = @('-c', "safe.directory=$root")
$remote = & git @git remote get-url origin 2>$null
if (-not $remote) {
  throw 'Remote origin is not configured. Run: git remote add origin <GitHub repository URL>.'
}

# Stage only lecture materials and site configuration, not unrelated working files.
& git @git add -- abstract lectures assets tools .github package.json README.md .gitignore
& git @git diff --cached --quiet
if ($LASTEXITCODE -eq 0) {
  Write-Host 'No changes to publish.'
  exit 0
}

& git @git commit -m $Message
& git @git push
Write-Host 'Changes pushed. GitHub Actions will build and deploy Pages.'

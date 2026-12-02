param(
  [string]$Message = "Обновить архив лекций"
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')
Set-Location $root

node tools/build-site.mjs

if (-not (Test-Path '.git')) {
  throw 'Git-репозиторий не найден. Сначала выполните: git init, затем добавьте remote origin.'
}

$remote = git remote get-url origin 2>$null
if (-not $remote) {
  throw 'Не настроен remote «origin». Добавьте его командой: git remote add origin <URL-репозитория-GitHub>.'
}

# Добавляются только материалы сайта и его настройка, а не посторонние файлы в рабочей папке.
git add -- abstract lectures assets tools .github package.json README.md .gitignore
$changes = git diff --cached --quiet
if ($LASTEXITCODE -eq 0) {
  Write-Host 'Изменений для публикации нет.'
  exit 0
}

git commit -m $Message
git push
Write-Host 'Изменения отправлены в GitHub. GitHub Actions соберёт и опубликует Pages.'

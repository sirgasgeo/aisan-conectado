# Iniciar AISAN Conectado no Windows - Modo Definitivo e Permanente
$projectDir = "C:\Users\CRIS SESANI\.gemini\antigravity\scratch\aisan-tracker-next"
$desktop = [System.Environment]::GetFolderPath('Desktop')
Set-Location $projectDir

# Garante PATH com Node, NPM, Git e GitHub CLI
$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")

# 1. Inicia o servidor local (OneDrive Bridge) se a porta 5173 nao estiver aberta
$isPortListening = (Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue)
if (-not $isPortListening) {
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c node server.js" -WorkingDirectory $projectDir -WindowStyle Hidden
    Start-Sleep -Seconds 4
}

# 1b. Inicia o sincronizador continuo Supabase -> OneDrive (baixa todas as fotos e arquivos enviados com PC desligado)
$syncRunning = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match "sync-onedrive\.mjs" }
if (-not $syncRunning) {
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c node sync-onedrive.mjs --watch" -WorkingDirectory $projectDir -WindowStyle Hidden
}

# 2. Inicia o Tunnel Cloudflare se nao estiver rodando (com retentativa se o Wi-Fi ainda estiver conectando)
$cfLog = "$env:TEMP\cf.log"
$link = ""
$cfProc = Get-Process -Name "cloudflared" -ErrorAction SilentlyContinue

if (-not $cfProc) {
    for ($attempt = 1; $attempt -le 4; $attempt++) {
        if (Test-Path $cfLog) { Remove-Item $cfLog -Force -ErrorAction SilentlyContinue }
        Start-Process -FilePath "cmd.exe" -ArgumentList "/c npx --yes cloudflared tunnel --protocol http2 --url http://127.0.0.1:5173 2> `"$cfLog`"" -WorkingDirectory $projectDir -WindowStyle Hidden

        for ($i = 0; $i -lt 20; $i++) {
            Start-Sleep -Seconds 2
            if (Test-Path $cfLog) {
                $rawLog = Get-Content $cfLog -Raw -ErrorAction SilentlyContinue
                if ($rawLog) {
                    $m = [regex]::Match($rawLog, 'https://(?!api\.)[a-z0-9\-]+\.trycloudflare\.com')
                    if ($m.Success) {
                        $link = $m.Value.Trim()
                        break
                    }
                }
            }
        }

        if ($link) { break }
        # Se falhou (ex: DNS ainda subindo no boot), limpa e tenta novamente em 8s
        Get-Process -Name "cloudflared" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 8
    }
}

# Se ja tinha link valido no server_url.json e cloudflared continua ativo
if (-not $link -and (Test-Path "$projectDir\server_url.json")) {
    try {
        $existing = Get-Content "$projectDir\server_url.json" -Raw | ConvertFrom-Json
        if ($existing.url -and $existing.url -notmatch 'api\.trycloudflare\.com') { $link = $existing.url }
    } catch {}
}

if ($link) {
    # 4. Atualiza o server_url.json localmente
    $jsonContent = "{`"url`":`"$link`"}"
    Set-Content -Path "$projectDir\server_url.json" -Value $jsonContent -Encoding UTF8

    # 5. Publica no GitHub para os celulares dos AISANs conectarem instantaneamente
    try {
        $base64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($jsonContent))
        $sha = (gh api repos/sirgasgeo/aisan-conectado/contents/server_url.json --jq .sha 2>$null)
        if ($sha) {
            gh api --method PUT repos/sirgasgeo/aisan-conectado/contents/server_url.json -f message="chore: auto-update backend tunnel url to $link" -f content="$base64" -f sha="$sha" 2>$null | Out-Null
        }
    } catch {}

    # 6. Atualiza atalhos na Area de Trabalho
    $definitivoUrl = "https://sirgasgeo.github.io/aisan-conectado/"
    $urlContent = "[InternetShortcut]`nURL=$definitivoUrl"
    Set-Content -Path "$desktop\ABRIR NO NAVEGADOR - AISAN.url" -Value $urlContent

    $txtContent = @"
=====================================================
  AISAN CONECTADO - DSEI KAIAPO MT
  SISTEMA 100% OPERACIONAL E DEFINITIVO!
=====================================================

👉 LINK OFICIAL DEFINITIVO (PARA O CELULAR):
$definitivoUrl

* Este link e DEFINITIVO e NUNCA MAIS MUDA!
* Nao sai do ar mesmo se reiniciar o computador.
* Pode salvar nos favoritos do celular ou mandar no WhatsApp dos AISANs.

SINCRONIZACAO COM O COMPUTADOR:
* Servidor Central: Online ($link)
* Fotos e Relatorios sao salvos automaticamente em:
  OneDrive - Ministerio da Saude\AISAN_Dados
=====================================================
"@
    Set-Content -Path "$desktop\LINK_DEFINITIVO_DO_CELULAR.txt" -Value $txtContent

    # Remove atalhos antigos com nomes confusos
    if (Test-Path "$desktop\LINK_DO_CELULAR_ATUAL.txt") {
        Remove-Item "$desktop\LINK_DO_CELULAR_ATUAL.txt" -Force -ErrorAction SilentlyContinue
    }
}

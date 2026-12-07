import { createClient } from '@supabase/supabase-js'
import fs from 'fs'
import path from 'path'
import os from 'os'

const SUPABASE_URL = 'https://nrdtgdegrdouuxvtxcdr.supabase.co'
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5yZHRnZGVncmRvdXV4dnR4Y2RyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTIwODQ2NjksImV4cCI6MjEwNzY2MDY2OX0.zo725ZQ1VOpmId_7xzazniajbed1TZ9-LaNgGEKu3yo'

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY)
const META_COLS = 'id, aisan_nome, polo_base, aldeia, data, tipo, descricao, status, timestamp, confirmado_por, confirmado_em'

function getAllOneDrivePaths() {
  const home = os.homedir()
  const paths = []

  const msParent = path.join(home, 'OneDrive - Ministério da Saúde')
  if (fs.existsSync(msParent)) {
    const msDir = path.join(msParent, 'AISAN_Dados')
    if (!fs.existsSync(msDir)) {
      try { fs.mkdirSync(msDir, { recursive: true }) } catch (_) {}
    }
    paths.push(msDir)
  }

  const personalParent = path.join(home, 'OneDrive')
  if (fs.existsSync(personalParent)) {
    const pDir = path.join(personalParent, 'AISAN_Dados')
    if (!fs.existsSync(pDir)) {
      try { fs.mkdirSync(pDir, { recursive: true }) } catch (_) {}
    }
    if (!paths.includes(pDir)) paths.push(pDir)
  }

  if (paths.length === 0) {
    const fallbackDir = path.join(home, 'OneDrive', 'AISAN_Dados')
    try { fs.mkdirSync(fallbackDir, { recursive: true }) } catch (_) {}
    paths.push(fallbackDir)
  }

  return paths
}

function readExistingReports(dirs) {
  const map = new Map()
  for (const dir of dirs) {
    for (const filename of ['relatorios_sesani.json', 'relatorios_sesani.backup.json']) {
      const file = path.join(dir, filename)
      if (fs.existsSync(file)) {
        try {
          const data = JSON.parse(fs.readFileSync(file, 'utf-8'))
          if (Array.isArray(data)) {
            for (const r of data) {
              if (!r || r.id == null) continue
              const id = Number(r.id)
              const prev = map.get(id)
              if (!prev) {
                map.set(id, { ...r, id, fotos: Array.isArray(r.fotos) ? r.fotos : [] })
              } else {
                const prevFotos = Array.isArray(prev.fotos) ? prev.fotos : []
                const curFotos = Array.isArray(r.fotos) ? r.fotos : []
                map.set(id, {
                  ...prev,
                  ...r,
                  id,
                  fotos: curFotos.length >= prevFotos.length ? curFotos : prevFotos
                })
              }
            }
          }
        } catch (_) {}
      }
    }
  }
  return map
}

let isSyncing = false

export async function syncFromSupabase() {
  if (isSyncing) return
  isSyncing = true

  try {
    // 1. Busca metadados leves (evita statement timeout 57014 do Supabase)
    const { data: metaRows, error } = await supabase
      .from('relatorios')
      .select(META_COLS)
      .order('id', { ascending: false })

    if (error) {
      console.error('Erro ao buscar metadados do Supabase:', error.message)
      return
    }

    const dirs = getAllOneDrivePaths()
    const mergedMap = readExistingReports(dirs)
    let photosDownloaded = 0

    // 2. Mescla metadados do Supabase e baixa fotos apenas do que ainda não tem localmente
    for (const r of (metaRows || [])) {
      const id = Number(r.id)
      const existing = mergedMap.get(id)
      let fotos = existing && Array.isArray(existing.fotos) ? existing.fotos : []

      if (fotos.length === 0) {
        try {
          const { data: photoRow, error: photoErr } = await supabase
            .from('relatorios')
            .select('id, fotos')
            .eq('id', id)
            .single()
          if (!photoErr && photoRow && Array.isArray(photoRow.fotos)) {
            fotos = photoRow.fotos
          }
        } catch (photoFetchErr) {
          console.warn(`Aviso ao baixar fotos do relatório ${id}:`, photoFetchErr.message)
        }
      }

      const normalized = {
        id,
        aisanNome: r.aisan_nome || existing?.aisanNome || 'AISAN',
        poloBase: r.polo_base || existing?.poloBase || '',
        aldeia: r.aldeia || existing?.aldeia || '',
        data: r.data || existing?.data || '',
        tipo: r.tipo || existing?.tipo || '',
        descricao: r.descricao || existing?.descricao || '',
        fotos,
        status: r.status || existing?.status || 'recebido',
        timestamp: r.timestamp || existing?.timestamp,
        confirmadoPor: r.confirmado_por ?? existing?.confirmadoPor ?? null,
        confirmadoEm: r.confirmado_em ?? existing?.confirmadoEm ?? null
      }

      mergedMap.set(id, normalized)
    }

    const allMerged = Array.from(mergedMap.values()).sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0))
    const jsonPayload = JSON.stringify(allMerged, null, 2)

    // 3. Salva fotos em disco e arquivos JSON completos em todas as pastas do OneDrive
    for (const dir of dirs) {
      const fotosDir = path.join(dir, 'Fotos_Relatorios')
      if (!fs.existsSync(fotosDir)) {
        fs.mkdirSync(fotosDir, { recursive: true })
      }

      for (const r of allMerged) {
        const safeName = (r.aisanNome || 'AISAN').replace(/[^a-zA-Z0-9_\-\u00C0-\u017F]/g, '_')
        const safeAldeia = (r.aldeia || 'Aldeia').replace(/[^a-zA-Z0-9_\-\u00C0-\u017F]/g, '_')
        const dataStr = r.data || 'data'
        const fotos = Array.isArray(r.fotos) ? r.fotos : []

        fotos.forEach((fotoBase64, idx) => {
          if (fotoBase64 && typeof fotoBase64 === 'string' && fotoBase64.includes('base64,')) {
            const base64Data = fotoBase64.split(';base64,').pop()
            const ext = fotoBase64.includes('image/png') ? 'png' : 'jpg'
            const filename = `${safeName}_${safeAldeia}_${dataStr}_foto${idx + 1}_${r.id}.${ext}`

            const fullPathRoot = path.join(dir, filename)
            const fullPathFotos = path.join(fotosDir, filename)

            if (!fs.existsSync(fullPathRoot)) {
              fs.writeFileSync(fullPathRoot, base64Data, { encoding: 'base64' })
              photosDownloaded++
            }
            if (!fs.existsSync(fullPathFotos)) {
              fs.writeFileSync(fullPathFotos, base64Data, { encoding: 'base64' })
            }
          }
        })
      }

      // Salva principal + backup de segurança
      fs.writeFileSync(path.join(dir, 'relatorios_sesani.json'), jsonPayload, 'utf-8')
      fs.writeFileSync(path.join(dir, 'relatorios_sesani.backup.json'), jsonPayload, 'utf-8')

      // Atualiza arquivos individuais por AISAN
      const reportsByAisan = {}
      allMerged.forEach(r => {
        const name = (r.aisanNome || 'AISAN').trim()
        if (!reportsByAisan[name]) reportsByAisan[name] = []
        reportsByAisan[name].push(r)
      })

      for (const [name, list] of Object.entries(reportsByAisan)) {
        const safeName = name.replace(/[^a-zA-Z0-9_\-\u00C0-\u017F]/g, '_')
        const aisanFile = path.join(dir, `atividades_${safeName}.json`)
        fs.writeFileSync(aisanFile, JSON.stringify(list, null, 2), 'utf-8')
      }
    }

    if (photosDownloaded > 0) {
      console.log(`[${new Date().toLocaleTimeString()}] Sincronizado: ${photosDownloaded} novas fotos salvas no OneDrive (${allMerged.length} relatórios totais)!`)
    }
  } finally {
    isSyncing = false
  }
}

async function main() {
  console.log('--- Sincronizador Supabase -> OneDrive Ativo (Modo Seguro Sem Timeout) ---')
  await syncFromSupabase()
  if (process.argv.includes('--watch')) {
    console.log('[Monitor Contínuo] Verificando novas fotos no Supabase a cada 30 segundos...')
    setInterval(async () => {
      try {
        await syncFromSupabase()
      } catch (err) {
        console.warn('Erro na sincronização periódica:', err.message)
      }
    }, 30000)
  }
}

main()

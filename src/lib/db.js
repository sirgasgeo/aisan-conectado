// src/lib/db.js
// Armazenamento local robusto em IndexedDB (capacidade de centenas de MB para fotos offline)

const DB_NAME = 'aisan_conectado_db'
const DB_VERSION = 1
const STORE_NAME = 'relatorios'
const LOCAL_STORAGE_KEY = 'aisan_meus_relatorios'

function openDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      return reject(new Error('IndexedDB indisponível'))
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = (e) => {
      const db = e.target.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export function saveLightweightLocalStorage(reports) {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(reports))
  } catch (_) {
    try {
      const compact = reports.map(r => ({
        ...r,
        fotos: Array.isArray(r.fotos) && r.fotos.length > 0 ? r.fotos.slice(0, 1) : [],
        photoCount: r.photoCount || (Array.isArray(r.fotos) ? r.fotos.length : 0)
      }))
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(compact))
    } catch (_) {
      try {
        const metaOnly = reports.map(r => ({
          ...r,
          fotos: [],
          photoCount: r.photoCount || (Array.isArray(r.fotos) ? r.fotos.length : 0)
        }))
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(metaOnly))
      } catch (_) {}
    }
  }
}

export async function getAllIndexedReports() {
  try {
    const db = await openDB()
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const store = tx.objectStore(STORE_NAME)
      const req = store.getAll()
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? req.result : []
        rows.sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0))
        resolve(rows)
      }
      req.onerror = () => resolve([])
    })
  } catch (_) {
    return []
  }
}

export async function saveReportsToIndexedDB(reports) {
  if (!Array.isArray(reports)) return
  try {
    const db = await openDB()
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      for (const r of reports) {
        if (r && r.id != null) {
          store.put({ ...r, id: Number(r.id) })
        }
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } catch (e) {
    console.warn('Erro ao salvar no IndexedDB:', e)
  }
}

export async function deleteReportFromIndexedDB(reportId) {
  try {
    const db = await openDB()
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).delete(Number(reportId))
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    })
  } catch (_) {}
}

export async function getLocalReportsSafe() {
  const idbReports = await getAllIndexedReports()
  let lsReports = []
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) lsReports = parsed
    }
  } catch (_) {}

  if (idbReports.length === 0 && lsReports.length === 0) return []

  const map = new Map()
  for (const r of lsReports) {
    if (r && r.id != null) map.set(Number(r.id), { ...r, id: Number(r.id) })
  }
  for (const r of idbReports) {
    if (r && r.id != null) {
      const id = Number(r.id)
      const existing = map.get(id)
      if (!existing) {
        map.set(id, { ...r, id })
      } else {
        const fotos = Array.isArray(r.fotos) && r.fotos.length > 0 ? r.fotos : (existing.fotos || [])
        map.set(id, { ...existing, ...r, id, fotos })
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0))
}

export async function persistReportsEverywhere(reports, updateLocalStorage = true) {
  await saveReportsToIndexedDB(reports)
  if (updateLocalStorage) {
    saveLightweightLocalStorage(reports)
  }
}

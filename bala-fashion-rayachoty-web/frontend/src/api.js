import { supabase } from './supabase'

const BASE = (import.meta.env.VITE_API_BASE_URL || 'https://bala-fashion-api.onrender.com/api').replace(/\/$/, '')
const REQUEST_TIMEOUT_MS = 20000

// In-memory cache for GET requests with expiration
const apiCache = new Map()
// In-flight request deduplication map
const inFlightRequests = new Map()

/**
 * Optimizes Cloudinary image URLs with automatic format, compression, and width bounds.
 */
export function optimizeImageUrl(url, { width = 600, quality = 'auto', format = 'auto' } = {}) {
  if (!url || typeof url !== 'string') return url
  // If it's a Cloudinary URL, inject transformations
  if (url.includes('res.cloudinary.com') && url.includes('/upload/')) {
    const parts = url.split('/upload/')
    const transformations = [`f_${format}`, `q_${quality}`]
    if (width) transformations.push(`w_${width}`, 'c_limit')
    return `${parts[0]}/upload/${transformations.join(',')}/${parts[1]}`
  }
  return url
}

export function clearApiCache(pattern) {
  if (!pattern) {
    apiCache.clear()
    return
  }
  for (const key of apiCache.keys()) {
    if (key.includes(pattern)) {
      apiCache.delete(key)
    }
  }
}

async function currentAccessToken(fallback) {
  if (!supabase || !fallback) return fallback
  const { data } = await supabase.auth.getSession()
  let session = data?.session
  if (!session) return fallback
  if (session.expires_at && session.expires_at * 1000 < Date.now() + 30_000) {
    const refreshed = await supabase.auth.refreshSession()
    if (refreshed.error) throw new Error('Your session expired. Please sign in again.')
    session = refreshed.data?.session || session
  }
  return session.access_token || fallback
}

async function request(path, options, token, retried = false) {
  const headers = new Headers(options.headers || {})
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  const externalSignal = options.signal
  const abortFromExternal = () => controller.abort()
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort()
    else externalSignal.addEventListener('abort', abortFromExternal, { once: true })
  }

  let response
  try {
    response = await fetch(`${BASE}${path}`, { ...options, signal: controller.signal, headers })
  } catch (error) {
    if (controller.signal.aborted && !externalSignal?.aborted) {
      throw new Error('The server took too long to respond. Please retry; if this continues, check the Render service logs.')
    }
    throw error
  } finally {
    clearTimeout(timeoutId)
    externalSignal?.removeEventListener('abort', abortFromExternal)
  }

  const type = response.headers.get('content-type') || ''
  const data = type.includes('application/json') ? await response.json() : await response.text()

  if (response.status === 401 && token && supabase && !retried) {
    const refreshed = await supabase.auth.refreshSession()
    const newToken = refreshed.data?.session?.access_token
    if (!refreshed.error && newToken && newToken !== token) {
      return request(path, options, newToken, true)
    }
  }
  if (!response.ok) {
    const message = typeof data === 'string' ? data : data?.detail || data?.error
    if (response.status === 401) throw new Error(message || 'Your session expired. Please sign in again.')
    if (response.status === 403) throw new Error(message || 'Your account does not have permission for this action.')
    throw new Error(message || `Request failed (${response.status})`)
  }
  return data
}

/**
 * Universal API helper with caching and request deduplication.
 */
export async function api(path, { token, noCache = false, forceRefresh = false, cacheTtl = 25000, ...options } = {}) {
  const method = (options.method || 'GET').toUpperCase()
  const accessToken = await currentAccessToken(token)

  // Invalidate relevant cache on mutating actions
  if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
    if (path.includes('/orders')) clearApiCache('/orders')
    if (path.includes('/products')) clearApiCache('/products')
    if (path.includes('/categories')) clearApiCache('/categories')
    if (path.includes('/vendors')) clearApiCache('/vendors')
    if (path.includes('/delivery')) clearApiCache('/delivery')
    if (path.includes('/seller')) clearApiCache('/seller')
    return request(path, options, accessToken)
  }

  // Handle caching and deduplication for GET requests
  const cacheKey = `${method}:${path}:${accessToken ? accessToken.slice(-16) : 'anon'}`

  if (!noCache && !forceRefresh) {
    const cached = apiCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data
    }
  }

  // Deduplicate identical in-flight requests
  if (inFlightRequests.has(cacheKey)) {
    return inFlightRequests.get(cacheKey)
  }

  const promise = (async () => {
    try {
      const data = await request(path, options, accessToken)
      if (!noCache && cacheTtl > 0) {
        apiCache.set(cacheKey, {
          data,
          expiresAt: Date.now() + cacheTtl,
        })
      }
      return data
    } finally {
      inFlightRequests.delete(cacheKey)
    }
  })()

  inFlightRequests.set(cacheKey, promise)
  return promise
}

import { z } from 'zod'
import { siteTarget } from './site-fetch.js'

export const url = z.string().max(2048).refine(value => {
  if (!value.isWellFormed() || !/^https:\/\//i.test(value) || /\s/.test(value)) return false
  try {
    const host = siteTarget(value).hostname.replace(/\.$/, '')
    return host.includes('.') && !/(?:^|\.)(?:lan|home|localdomain|intranet|onion|arpa)$/i.test(host)
      && host.split('.').every(s => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(s))
  } catch { return false }
})

import { loadConfig } from './config.js'
import { createRelay } from './server.js'

const config = loadConfig()
if (!config.apns && !config.fcm)
  console.warn('No APNS_KEY or FCM_SERVICE_ACCOUNT set: every push will fail. See relay/README.md.')
if (!config.keys.length)
  console.warn('RELAY_KEYS is empty: anyone who can reach this relay can send pushes through it.')
createRelay(config).listen(config.port, () =>
  console.log(`push relay listening on :${config.port} (apns: ${!!config.apns}, fcm: ${!!config.fcm})`),
)

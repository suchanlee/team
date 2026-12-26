import { homedir } from 'node:os'
import { join } from 'node:path'
export const home = join(
  homedir(),
  'Library',
  'Application Support',
  'Engineering Team',
)
export const socket = join(home, 'team.sock')

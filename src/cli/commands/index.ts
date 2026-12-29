import type { Command } from '../../types/index.js';
import { add } from './add.js';
import { build } from './build.js';
import { doctor } from './doctor.js';
import { sessionStart } from './hook.js';
import { init } from './init.js';
import { migrate } from './migrate.js';
import { publish } from './publish.js';
import { pull } from './pull.js';
import { remove } from './remove.js';
import { sync } from './sync.js';
import { groupAdd, groupList, groupRemove } from './group.js';
import { callees, callers, impact, path } from './query.js';
import { stats } from './stats.js';
import { setup } from './setup.js';
import { status } from './status.js';
import { uninstall } from './uninstall.js';
import { verify } from './verify.js';
import { measure } from './measure.js';
import { mcp } from './mcp.js';
import { site } from './site.js';

/** Every command, in the order of the help. */
export const commands: readonly Command[] = [
  setup,
  init,
  migrate,
  add,
  remove,
  groupList,
  groupAdd,
  groupRemove,
  build,
  publish,
  sync,
  pull,
  status,
  verify,
  doctor,
  callers,
  callees,
  path,
  impact,
  stats,
  site,
  mcp,
  measure,
  sessionStart,
  uninstall,
];

import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';

export function validatePiName(name) {
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(name)) {
    throw Error('Invalid --pi name (expected 1-32 lowercase letters, digits, underscores or hyphens, starting with a letter or digit)');
  }
  return name;
}

export function cliTarget(options, env = process.env) {
  if (env.PUI_ROAM_DIR !== undefined) {
    if (options.pi !== undefined) throw Error('--pi conflicts with PUI_ROAM_DIR');
    return env.PUI_ROAM_DIR;
  }
  return { pi: validatePiName(options.pi ?? env.PUI_ROAM_PI ?? 'pui-roam') };
}

// Match piDirsOn and pi-env's absolute-only platform overrides.
export function namedPaths(name, platform = process.platform, env = process.env, home = homedir()) {
  validatePiName(name);
  const path = platform === 'win32' ? win32 : posix;
  const base = (value, fallback) => value && path.isAbsolute(value) ? value : path.join(home, fallback);
  const config = platform === 'darwin' || platform === 'win32'
    ? path.join(home, '.config') : base(env.XDG_CONFIG_HOME, '.config');
  let data;
  if (platform === 'win32') data = path.join(base(env.LOCALAPPDATA, 'AppData/Local'), 'Pi');
  else if (platform === 'darwin') data = path.join(home, 'Library/Application Support/Pi');
  else data = path.join(base(env.XDG_DATA_HOME, '.local/share'), 'pi');
  return { dir: path.join(config, 'pi', 'server', name), data: path.join(data, 'pis', name) };
}

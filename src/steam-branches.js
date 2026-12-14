'use strict';

// Steam beta branch helpers for the SCP:SL dedicated server (App 996560).
// Pure functions only: no process spawning, so they can be unit tested anywhere.
const APP_ID = '996560';
const DEFAULT_BRANCH = 'public';

// Steam branch names are short identifiers chosen by the developer (public, public-beta, ...).
const isValidBranch = name => typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name);
// Beta passwords are passed as a single SteamCMD argument: printable ASCII, no spaces or quotes.
const isValidBetaPassword = value => typeof value === 'string' && /^[\x21\x23-\x7e]{1,128}$/.test(value);
const normalizeBranch = name => {
  const value = typeof name === 'string' ? name.trim() : '';
  return value || DEFAULT_BRANCH;
};

// Always pass -beta: omitting it keeps whatever branch is already installed, so an
// explicit "-beta public" is what moves a server from a beta back to the stable release.
function appUpdateArgs(installDir, branch = DEFAULT_BRANCH, password = '') {
  const args = ['+force_install_dir', installDir, '+login', 'anonymous', '+app_update', APP_ID, '-beta', normalizeBranch(branch)];
  if (password) args.push('-betapassword', password);
  args.push('validate', '+quit');
  return args;
}
function describeArgs(args) {
  const shown = args.map((arg, i) => args[i - 1] === '-betapassword' ? '********' : arg);
  return 'steamcmd.exe ' + shown.map(a => /\s/.test(a) ? `"${a}"` : a).join(' ');
}
const appInfoArgs = () => ['+login', 'anonymous', '+app_info_update', '1', '+app_info_print', APP_ID, '+quit'];

// Minimal Valve KeyValues (VDF) parser for SteamCMD app_info_print / appmanifest output.
function parseVdf(text) {
  const tokens = [];
  const re = /"((?:[^"\\]|\\.)*)"|([{}])|\/\/[^\n]*/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[1] !== undefined) tokens.push({ s: m[1].replace(/\\(["\\])/g, '$1').replace(/\\n/g, '\n').replace(/\\t/g, '\t') });
    else if (m[2]) tokens.push(m[2]);
  }
  let i = 0;
  const block = () => {
    const out = {};
    while (i < tokens.length) {
      const key = tokens[i++];
      if (key === '}') return out;
      if (typeof key !== 'object') continue;
      const value = tokens[i++];
      if (value === '{') out[key.s] = block();
      else if (value && typeof value === 'object') out[key.s] = value.s;
      else if (value === '}') return out;
    }
    return out;
  };
  return block();
}
const lowerKeys = obj => Object.fromEntries(Object.entries(obj || {}).map(([k, v]) => [k.toLowerCase(), v]));

function parseAppInfoBranches(text) {
  const raw = String(text || '');
  // Several app_info_print blocks may be printed; use the last one. Match only the
  // block header ("996560" followed by "{"), never values such as "gameid" "996560".
  const headers = [...raw.matchAll(new RegExp(`(?:^|\\n)[ \\t]*"${APP_ID}"\\s*\\{`, 'g'))];
  if (!headers.length) return [];
  const start = headers.at(-1).index;
  const root = parseVdf(raw.slice(start))[APP_ID];
  const branches = lowerKeys(lowerKeys(lowerKeys(root).depots).branches);
  return Object.entries(branches).filter(([name, info]) => isValidBranch(name) && info && typeof info === 'object').map(([name, info]) => {
    const data = lowerKeys(info);
    const updated = Number(data.timeupdated);
    return {
      name,
      buildId: data.buildid || null,
      updated: Number.isFinite(updated) && updated > 0 ? new Date(updated * 1000).toISOString() : null,
      passwordRequired: data.pwdrequired === '1',
      description: typeof data.description === 'string' ? data.description.slice(0, 200) : ''
    };
  }).sort((a, b) => (a.name === DEFAULT_BRANCH ? -1 : b.name === DEFAULT_BRANCH ? 1 : a.name.localeCompare(b.name)));
}

// steamapps/appmanifest_996560.acf records the installed build and beta key.
function parseAppManifest(text) {
  const state = lowerKeys(parseVdf(String(text || '')).AppState);
  if (!state.appid && !state.buildid) return null;
  const user = lowerKeys(state.userconfig);
  const mounted = lowerKeys(state.mountedconfig);
  return { buildId: state.buildid || null, branch: normalizeBranch(user.betakey || mounted.betakey || ''), updated: Number(state.lastupdated) > 0 ? new Date(Number(state.lastupdated) * 1000).toISOString() : null };
}

// SteamCMD error lines for a wrong/missing beta password or an unknown branch.
function steamBranchError(line) {
  if (/beta password|invalid password|password (?:is )?(?:required|incorrect|invalid)|pwd ?required/i.test(line)) return 'betaPasswordInvalid';
  if (/(?:invalid|unknown|missing) (?:beta|branch)|beta (?:branch )?.*not found|no such (?:beta|branch)/i.test(line)) return 'branchInvalid';
  return null;
}

module.exports = { APP_ID, DEFAULT_BRANCH, isValidBranch, isValidBetaPassword, normalizeBranch, appUpdateArgs, describeArgs, appInfoArgs, parseVdf, parseAppInfoBranches, parseAppManifest, steamBranchError };

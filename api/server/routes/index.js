const accessPermissions = require('./accessPermissions');
const assistants = require('./assistants');
const categories = require('./categories');
const admin = require('./admin');
const codeEnvironments = require('./code-environments');
const endpoints = require('./endpoints');
const staticRoute = require('./static');
const messages = require('./messages');
const memories = require('./memories');
const presets = require('./presets');
const projects = require('./projects');
const prompts = require('./prompts');
const schedules = require('./schedules');
const events = require('./events');
const ingress = require('./ingress');
const skills = require('./skills');
const balance = require('./balance');
const actions = require('./actions');
const apiKeys = require('./apiKeys');
const banner = require('./banner');
const openapi = require('./openapi');
const search = require('./search');
const models = require('./models');
const convos = require('./convos');
const pullRequests = require('./pullRequests');
const traces = require('./traces');
const config = require('./config');
const agents = require('./agents');
const channels = require('./channels');
const roles = require('./roles');
const oauthDevice = require('./oauthDevice');
const device = require('./device');
const oauth = require('./oauth');
const files = require('./files');
const share = require('./share');
const tags = require('./tags');
const auth = require('./auth');
const keys = require('./keys');
const user = require('./user');
const mcp = require('./mcp');
const rum = require('./rum');
const insights = require('./insights');

module.exports = {
  pullRequests,
  insights,
  rum,
  mcp,
  auth,
  admin,
  codeEnvironments,
  keys,
  apiKeys,
  user,
  tags,
  roles,
  oauth,
  oauthDevice,
  device,
  files,
  share,
  banner,
  openapi,
  agents,
  channels,
  convos,
  traces,
  search,
  config,
  models,
  prompts,
  projects,
  schedules,
  events,
  ingress,
  skills,
  actions,
  presets,
  balance,
  messages,
  memories,
  endpoints,
  assistants,
  categories,
  staticRoute,
  accessPermissions,
};

// All configuration is environment variables. No config file to learn.
const env = process.env;

export const config = {
  port: Number(env.MS_PORT ?? 8787),
  mode: env.MS_MODE ?? 'auto', // auto | cloud | local
  cloudUrl: env.MS_CLOUD_URL ?? 'https://api.anthropic.com',
  localUrl: env.MS_LOCAL_URL ?? 'http://localhost:11434',
  localModel: env.MS_LOCAL_MODEL ?? 'qwen3-coder:30b',
  localApiKey: env.MS_LOCAL_API_KEY ?? 'local',
  localHealthPath: env.MS_LOCAL_HEALTH_PATH ?? '/',
  // Claude Code asks for up to 128k output tokens; local models can't.
  localMaxTokens: Number(env.MS_LOCAL_MAX_TOKENS ?? 8192),
  // The local model's context window (match OLLAMA_CONTEXT_LENGTH). Passed to
  // Claude Code by `msel claude` so it compacts before overflowing.
  localContextTokens: Number(env.MS_LOCAL_CONTEXT ?? 65536),
};

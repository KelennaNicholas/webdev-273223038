export const REQUIRED_ENVIRONMENT_VARIABLES = ['DATABASE_URL'];

export function validateEnvironment(requiredVariables = REQUIRED_ENVIRONMENT_VARIABLES, environment = process.env) {
  const missing = requiredVariables.filter((name) => !environment[name]?.trim());
  if (missing.length > 0) {
    throw new Error(`Missing required environment variable(s): ${missing.join(', ')}`);
  }
}
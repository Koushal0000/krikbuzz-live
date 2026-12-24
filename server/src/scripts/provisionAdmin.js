import { connectDB, disconnectDB } from '../config/db.js';
import { getEnv } from '../config/env.js';
import { provisionAdminUser } from '../services/auth.service.js';
import { adminProvisionSchema } from '../validators/auth.validators.js';

/**
 * Idempotent admin provisioning script.
 * Reads credentials strictly from environment variables — never hardcodes defaults.
 *
 * Usage:
 *   ADMIN_NAME="Admin" ADMIN_EMAIL="admin@example.com" ADMIN_PASSWORD="..." npm run admin:provision
 */
async function run() {
  const env = getEnv();

  const parsed = adminProvisionSchema.safeParse({
    name: process.env.ADMIN_NAME,
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  });

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('\n  - ');
    throw new Error(`Invalid admin provisioning env vars:\n  - ${issues}`);
  }

  await connectDB(env.MONGODB_URI);

  try {
    const { action, user } = await provisionAdminUser(parsed.data);
    console.log(
      `[admin:provision] Successfully ${action} admin user: ${user.email} (role=${user.role})`
    );
  } finally {
    await disconnectDB();
  }
}

run().catch((err) => {
  console.error('[admin:provision] Failed:', err.message);
  process.exit(1);
});

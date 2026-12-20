import 'dotenv/config';
import app from './app.js';
import { initSocket } from './socket/index.js';
import { connectDB } from './config/database.js';
import { assertAuthConfig } from './utils/jwt.js';

const PORT = Number(process.env.PORT) || 5000;
const URL = process.env.FRONTEND_URL

async function startServer(): Promise<void> {
  try {
    // Fail fast if JWT_SECRET / JWT_EXPIRES_IN are missing.
    assertAuthConfig();

    // Start listening only after the database is connected.
    await connectDB();

    const server = app.listen(PORT, () => {
      console.log(`Backend running at ${URL}:${PORT}`);
    });

    // Render's proxy keeps idle connections for ~60 s. Node's default (5 s) closes them first,
    // which shows up as sporadic 502s and slow first requests. Stay above the proxy's timeout.
    server.keepAliveTimeout = 65_000;
    server.headersTimeout = 66_000;

    initSocket(server);

    // For example: port 5000 is already used by another program.
    server.on('error', (error) => {
      console.error('Server error:', error.message);
      process.exit(1);
    });
  } catch (error) {
    console.error('Failed to start the backend:', error);
    process.exit(1);
  }
}

startServer();
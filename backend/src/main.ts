import { NestFactory } from '@nestjs/core';
import { getConnectionToken } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { abortOnError: false });
  const port = process.env.PORT ?? 3000;
  await app.listen(port);

  const connection = app.get<Connection>(getConnectionToken());
  const dbStatus =
    connection.readyState === 1
      ? `✅ Connected to MongoDB Atlas (database: ${connection.name})`
      : '❌ Not connected to MongoDB';

  console.log('\n======================================================');
  console.log(' 🛒 ShopSphere Backend is running!');
  console.log(` ➜  Local URL:   http://localhost:${port}`);
  console.log(` ➜  Database:    ${dbStatus}`);
  console.log('======================================================\n');
}

bootstrap().catch((err: Error) => {
  console.error('\n======================================================');
  console.error(' ❌ ShopSphere Backend failed to start!');
  console.error(` ➜  Reason: ${err.message}`);
  console.error('    Check MONGODB_URI in backend/.env and that your IP');
  console.error('    is allowed in MongoDB Atlas > Network Access.');
  console.error('======================================================\n');
  process.exit(1);
});

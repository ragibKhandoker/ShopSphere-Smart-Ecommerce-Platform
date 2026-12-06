import { Logger, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { AppController } from './app.controller';
import { AppService } from './app.service';

const dbLogger = new Logger('MongoDB');

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const uri = config.get<string>('MONGODB_URI');
        if (!uri) {
          throw new Error(
            '❌ MONGODB_URI is not set. Add it to backend/.env (see .env.example).',
          );
        }
        return {
          uri,
          retryAttempts: 3,
          retryDelay: 3000,
          serverSelectionTimeoutMS: 10000,
          connectionFactory: (connection: Connection) => {
            connection.on('connected', () =>
              dbLogger.log(
                `✅ MongoDB Atlas Connected! (database: ${connection.name})`,
              ),
            );
            connection.on('disconnected', () =>
              dbLogger.warn('⚠️ MongoDB disconnected'),
            );
            connection.on('error', (err: Error) =>
              dbLogger.error(`❌ MongoDB connection error: ${err.message}`),
            );
            return connection;
          },
        };
      },
    }),
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}

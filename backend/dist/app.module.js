"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AppModule = void 0;
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config");
const mongoose_1 = require("@nestjs/mongoose");
const app_controller_1 = require("./app.controller");
const app_service_1 = require("./app.service");
const dbLogger = new common_1.Logger('MongoDB');
let AppModule = class AppModule {
};
exports.AppModule = AppModule;
exports.AppModule = AppModule = __decorate([
    (0, common_1.Module)({
        imports: [
            config_1.ConfigModule.forRoot({ isGlobal: true }),
            mongoose_1.MongooseModule.forRootAsync({
                inject: [config_1.ConfigService],
                useFactory: (config) => {
                    const uri = config.get('MONGODB_URI');
                    if (!uri) {
                        throw new Error('❌ MONGODB_URI is not set. Add it to backend/.env (see .env.example).');
                    }
                    return {
                        uri,
                        retryAttempts: 3,
                        retryDelay: 3000,
                        serverSelectionTimeoutMS: 10000,
                        connectionFactory: (connection) => {
                            connection.on('connected', () => dbLogger.log(`✅ MongoDB Atlas Connected! (database: ${connection.name})`));
                            connection.on('disconnected', () => dbLogger.warn('⚠️ MongoDB disconnected'));
                            connection.on('error', (err) => dbLogger.error(`❌ MongoDB connection error: ${err.message}`));
                            return connection;
                        },
                    };
                },
            }),
        ],
        controllers: [app_controller_1.AppController],
        providers: [app_service_1.AppService],
    })
], AppModule);
//# sourceMappingURL=app.module.js.map
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const core_1 = require("@nestjs/core");
const mongoose_1 = require("@nestjs/mongoose");
const app_module_1 = require("./app.module");
async function bootstrap() {
    const app = await core_1.NestFactory.create(app_module_1.AppModule, { abortOnError: false });
    const port = process.env.PORT ?? 3000;
    await app.listen(port);
    const connection = app.get((0, mongoose_1.getConnectionToken)());
    const dbStatus = connection.readyState === 1
        ? `✅ Connected to MongoDB Atlas (database: ${connection.name})`
        : '❌ Not connected to MongoDB';
    console.log('\n======================================================');
    console.log(' 🛒 ShopSphere Backend is running!');
    console.log(` ➜  Local URL:   http://localhost:${port}`);
    console.log(` ➜  Database:    ${dbStatus}`);
    console.log('======================================================\n');
}
bootstrap().catch((err) => {
    console.error('\n======================================================');
    console.error(' ❌ ShopSphere Backend failed to start!');
    console.error(` ➜  Reason: ${err.message}`);
    console.error('    Check MONGODB_URI in backend/.env and that your IP');
    console.error('    is allowed in MongoDB Atlas > Network Access.');
    console.error('======================================================\n');
    process.exit(1);
});
//# sourceMappingURL=main.js.map
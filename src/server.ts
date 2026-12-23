import { env } from './env.js';
import { buildApp } from './app.js';
import { grantEventBadge, loadCustomBadges } from './badges.js';
import { sealLegacySecrets } from './seal-legacy.js';
import { startAchievements } from './achievements.js';
import { startBackupSchedule } from './backup.js';
import { startAutoViews } from './autoviews.js';
import { startPresenceBot } from './presence.js';
import { seedContent } from './content.js';
import { startDraws } from './draw.js';
import { startEventAnnouncements } from './event-announcements.js';

const app = await buildApp();

await loadCustomBadges();
await seedContent();
await grantEventBadge();
await sealLegacySecrets(app.log);

startPresenceBot(app.log);
startBackupSchedule(app.log);
startAutoViews(app.log);
startAchievements(app.log);
startDraws(app.log);
startEventAnnouncements(app.log);

try {
  await app.listen({ port: env.PORT, host: env.HOST });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

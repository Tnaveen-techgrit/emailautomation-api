const { DataSource } = require('typeorm');
const path = require('path');

async function checkLogs() {
  const dataSource = new DataSource({
    type: 'sqlite',
    database: 'hr-automation.db',
    entities: [
      path.join(__dirname, 'dist/modules/employee/entities/employee.entity.js'),
      path.join(__dirname, 'dist/modules/template/entities/template.entity.js'),
      path.join(__dirname, 'dist/modules/email/entities/email-log.entity.js'),
      path.join(__dirname, 'dist/modules/email/entities/system-setting.entity.js'),
    ],
  });

  try {
    await dataSource.initialize();
    const logRepo = dataSource.getRepository('EmailLog');
    const logs = await logRepo.find({ order: { createdAt: 'DESC' }, take: 1 });
    console.log('Latest Log:', JSON.stringify(logs[0], null, 2));
  } catch (error) {
    console.error('Check failed:', error);
  } finally {
    await dataSource.destroy();
  }
}

checkLogs();

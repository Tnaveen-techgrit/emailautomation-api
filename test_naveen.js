const { DataSource } = require('typeorm');
const path = require('path');
const fs = require('fs');

async function runTest() {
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
    console.log('Connected to database');

    const empRepo = dataSource.getRepository('Employee');
    const templateRepo = dataSource.getRepository('Template');

    // 1. Create Naveen
    const today = new Date().toISOString().split('T')[0];
    let naveen = await empRepo.findOneBy({ email: 'thatikondanaveen26@gmail.com' });
    
    if (!naveen) {
      naveen = empRepo.create({
        name: 'Naveen',
        email: 'thatikondanaveen26@gmail.com',
        dob: today,
        doj: today,
        photoUrl: 'uploads/naveen_photo.png'
      });
      await empRepo.save(naveen);
      console.log('Registered Naveen');
    } else {
      naveen.dob = today;
      naveen.doj = today;
      naveen.photoUrl = 'uploads/naveen_photo.png';
      await empRepo.save(naveen);
      console.log('Updated Naveen dates to today');
    }

    // 2. Ensure Birthday Template exists
    let bdayTemplate = await templateRepo.findOneBy({ type: 'birthday' });
    if (!bdayTemplate) {
      bdayTemplate = templateRepo.create({
        type: 'birthday',
        subject: 'Happy Birthday Naveen!',
        body: 'Happy Birthday to our amazing team member!',
        imageConfig: { x: 50, y: 50, width: 200, height: 200 },
        nameConfig: { x: 300, y: 100, fontSize: 48, color: '#FF7B00' },
        greetingConfig: { x: 300, y: 160, fontSize: 24, color: '#333333' }
      });
      await templateRepo.save(bdayTemplate);
      console.log('Created Birthday template');
    }

    console.log('Ready to trigger automation. Please check your email shortly.');
  } catch (error) {
    console.error('Test failed:', error);
  } finally {
    await dataSource.destroy();
  }
}

runTest();

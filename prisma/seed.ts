import 'dotenv/config';
import bcrypt from 'bcrypt';
import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  PrismaClient,
  StaffRole,
  StaffStatus,
} from '../src/generated/prisma/client.js';

interface SeedStaffSpec {
  email: string;
  name: string;
  password: string;
  role: StaffRole;
}

function readRequiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(
      `Missing required seed environment variable: ${name}. Set it in .env before running the seed script.`,
    );
  }
  return value;
}

function validateSeedPassword(name: string, password: string): string {
  if (password.length < 6) {
    throw new Error(
      `Seed environment variable ${name} must be at least 6 characters long.`,
    );
  }
  return password;
}

function getAdminSeedSpec(): SeedStaffSpec {
  const adminEmail = readRequiredEnv('SEED_ADMIN_EMAIL').toLowerCase();
  const adminPassword = validateSeedPassword(
    'SEED_ADMIN_PASSWORD',
    readRequiredEnv('SEED_ADMIN_PASSWORD'),
  );
  const adminName = process.env['SEED_ADMIN_NAME']?.trim() || 'Agency Admin';

  return {
    email: adminEmail,
    name: adminName,
    password: adminPassword,
    role: StaffRole.OWNER_ADMIN,
  };
}

async function ensureAdminUser(prisma: PrismaClient, spec: SeedStaffSpec) {
  const existing = await prisma.staffUser.findUnique({
    where: { email: spec.email },
  });
  if (existing) {
    return existing;
  }

  const passwordHash = await bcrypt.hash(spec.password, 10);
  const created = await prisma.staffUser.create({
    data: {
      email: spec.email,
      name: spec.name,
      passwordHash,
      role: spec.role,
      status: StaffStatus.ACTIVE,
    },
  });
  console.log(`Created ${spec.role}: ${spec.email}`);
  return created;
}

async function resetDatabase(prisma: PrismaClient) {
  console.log('Resetting all tables in dependency order...');
  await prisma.payment.deleteMany();
  await prisma.visaInquiry.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.aiDraft.deleteMany();
  await prisma.quotationItem.deleteMany();
  await prisma.quotation.deleteMany();
  await prisma.followUpTask.deleteMany();
  await prisma.leadNote.deleteMany();
  await prisma.lead.deleteMany();
  await prisma.visaServiceRequirement.deleteMany();
  await prisma.visaService.deleteMany();
  await prisma.country.deleteMany();
  await prisma.package.deleteMany();
  await prisma.agencySettings.deleteMany();
  await prisma.staffUser.deleteMany();
  console.log('All tables cleared.');
}

async function seed() {
  const adminSpec = getAdminSeedSpec();
  const shouldReset = process.argv.includes('--reset');
  const connectionString =
    process.env.DATABASE_URL ||
    'postgresql://postgres:postgres@localhost:5432/travelpilot?schema=public';
  const pool = new pg.Pool({ connectionString });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  try {
    if (shouldReset) {
      await resetDatabase(prisma);
    }

    console.log('Seeding agency settings and OWNER_ADMIN account...');

    const existingSettings = await prisma.agencySettings.findFirst();
    if (!existingSettings) {
      await prisma.agencySettings.create({
        data: {
          agencyName: 'Daily Fly Travel & Tours',
          legalName: 'Daily Fly Travel & Tours',
          email: 'dailyflytraveltours@gmail.com',
          phone: '01355-289399',
          address:
            'Feni Center, 5th floor, Lift (4), Post Office Road, Feni, Bangladesh, 3900',
          website: 'https://www.daily-fly.com',
          defaultCurrency: 'BDT',
          taxRate: 0.0,
          quotationTerms:
            '1. This quotation is valid for 7 days from the date of issue.\n' +
            '2. Prices are subject to airline/hotel availability at the time of final booking confirmation.\n' +
            '3. Embassy visa fees and biometrics are subject to official authority tariffs.\n' +
            '4. Advance payment is required upon formal booking confirmation.',
          quotationValidityDays: 7,
        },
      });
      console.log('Created agency settings.');
    }

    await ensureAdminUser(prisma, adminSpec);

    console.log('Database seeding complete (admin + agency settings only).');
  } catch (error) {
    console.error('Seeding error:', error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

void seed();

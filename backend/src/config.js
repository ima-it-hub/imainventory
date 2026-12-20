try {
  require('dotenv').config();
} catch {
  // Optional: process env can still be provided by the host.
}

function postgresConnectionString(raw) {
  const value = String(raw || '').trim();
  if (!value) return value;

  try {
    const url = new URL(value);
    if (url.hostname.endsWith('pooler.supabase.com') && (!url.port || url.port === '5432')) {
      url.port = '6543';
    }
    return url.toString();
  } catch {
    return value;
  }
}

module.exports = {
  app: {
    port: Number(process.env.PORT || 4000),
    corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  },
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || 'wh7led5',
    apiKey: process.env.CLOUDINARY_API_KEY || '982532856713325',
    apiSecret: process.env.CLOUDINARY_API_SECRET || '',
  },
  rh: {
    payrollSummaryUrl: process.env.RH_PAYROLL_SUMMARY_URL || 'https://ima-rh.vercel.app/api/external/payroll-summary',
    apiToken: process.env.RH_API_TOKEN || '',
  },
  database: {
    odbc: {
      dsn: process.env.ODBC_DSN || 'basse silwan',
      connectionString:
        process.env.ODBC_CONNECTION_STRING ||
        'Driver={PostgreSQL Unicode(x64)};Server=191.164.16.153;Port=5432;Database=rp_central;Uid=postgres;Pwd=;sslmode=disable;',
    },
    postgres: {
      connectionString: postgresConnectionString(
        process.env.POSTGRES_CONNECTION_STRING ||
        'postgresql://postgres.mkvgxkhtwuwdcimuwhmk:STOREima%402023@aws-1-eu-west-1.pooler.supabase.com:5432/postgres',
      ),
    },
  },
};

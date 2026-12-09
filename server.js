const app = require('./src/app');
const { isVercel } = require('./src/supabase');

const PORT = process.env.PORT || 3000;

if (!isVercel && require.main === module) {
  app.listen(PORT, () => {
    console.log(`Salao Multi-Tenant Server running on http://localhost:${PORT}`);
  });
}

module.exports = app;

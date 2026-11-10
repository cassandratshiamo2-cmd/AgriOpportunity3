const net = require('node:net');
const { spawn } = require('node:child_process');

const port = 8081;

function checkPortAvailable() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(port, 'localhost', () => {
      server.close((error) => error ? reject(error) : resolve());
    });
  });
}

async function startExpo() {
  try {
    await checkPortAvailable();
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use. Stop that process before starting Expo.`);
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  const expoCli = require.resolve('expo/bin/cli');
  const child = spawn(process.execPath, [
    expoCli,
    'start',
    ...process.argv.slice(2).filter((argument, index, arguments_) => {
      if (argument === '--port') return false;
      if (arguments_[index - 1] === '--port' || argument.startsWith('--port=')) return false;
      return true;
    }),
    '--port',
    String(port),
  ], { stdio: 'inherit' });

  child.on('error', (error) => {
    console.error(`Could not start Expo: ${error.message}`);
    process.exitCode = 1;
  });
  child.on('exit', (code) => {
    process.exitCode = code ?? 1;
  });
}

startExpo().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Could not start Expo.');
  process.exitCode = 1;
});

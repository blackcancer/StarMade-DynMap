/** Await database readiness and socket binding, then drain HTTP before closing workers and readers. */
export async function startMapServer({ env, Data, lod, makeServer, log, onSignal, exit, fail, shutdownMs=20000, drainMs=3000 }) {
  const port = Number(env.PORT ?? 8006), host = env.HOST ?? '0.0.0.0';
  const data = new Data(env.STARMADE_DIR ?? '/srv/StarMade', env.STARMADE_WORLD ?? 'world0');
  env.HSQLDB_JAR ??= `${env.STARMADE_DIR ?? '/srv/StarMade'}/lib/hsqldb.jar`;
  let server;
  try {
    await data.open(); await lod.start(); server = makeServer(data, lod);
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => { server.removeListener('error', reject); resolve(); });
    });
    log(`StarMade DynMap: http://${host}:${port}`);
    let stopping = false;
    const shutdown = async () => {
      if (stopping) return;
      stopping = true;
      let phase='HTTP drain',timer,disconnect;
      const drain=async()=>{
        const closed=new Promise(resolve=>server.close(resolve));
        data.tracking?.notify();
        disconnect=setTimeout(()=>server.closeAllConnections(),drainMs);
        await closed;
        clearTimeout(disconnect);
        phase='LOD shutdown';
        await lod.close();
        phase='database shutdown';
        await data.close();
      };
      try{
        const deadline=new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(new Error('Shutdown timed out during '+phase)),shutdownMs);
        });
        await Promise.race([drain(),deadline]);
        exit(0);
      }catch(error){
        fail(error);exit(1);
      }finally{clearTimeout(timer);clearTimeout(disconnect);}
    };
    onSignal('SIGINT', shutdown); onSignal('SIGTERM', shutdown);
    return server;
  } catch (error) {
    fail(error);
    if (server) server.close();
    await lod.close(); await data.close(); return null;
  }
}

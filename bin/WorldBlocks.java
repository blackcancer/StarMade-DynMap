import java.io.*;
import java.util.Random;
import org.schema.game.common.controller.*;
import org.schema.game.common.data.element.ElementKeyMap;
import org.schema.game.common.data.world.*;
import org.schema.game.server.controller.*;
import org.schema.game.server.controller.world.factory.*;
import org.schema.common.util.linAlg.Vector3i;

import org.schema.game.common.data.Dodecahedron;
import org.schema.game.common.data.Icosahedron;
import org.schema.game.server.controller.world.factory.planet.terrain.TerrainGeneratorEarth;
import javax.vecmath.Matrix3f;
import javax.vecmath.Vector3f;
import com.bulletphysics.linearmath.Transform;

/** Isolated, read-only adapter for the installed game's world factories. */
public class WorldBlocks {
 static WorldCreatorFactory planet(long seed,int gen,int side,float radius) {
   Dodecahedron shape=new Dodecahedron(radius);
   shape.create();
   Transform inverse=shape.getTransform(side,new Transform(),-.5f,-.5f);
   inverse.inverse();
   Vector3f[] polygon=shape.getPolygon(side);
   Matrix3f turn=new Matrix3f();
   turn.rotY((float)Math.PI);
   for(Vector3f point:polygon){inverse.transform(point);point.y=0;turn.transform(point);}
   return switch(gen){
     case 1->new WorldCreatorPlanetEarthFactory(seed,polygon,radius);
     case 2->new WorldCreatorPlanetDesertFactory(seed,polygon,radius);
     case 3->new WorldCreatorPlanetColumnyFactory(seed,polygon,radius);
     case 4->new WorldCreatorPlanetIceFactory(seed,polygon,radius);
     default->new WorldCreatorPlanetMarsFactory(seed,polygon,radius);
   };
 }

 public static void main(String[] args) throws Exception {
   DataOutputStream out=new DataOutputStream(new BufferedOutputStream(System.out));
   System.setOut(System.err);
   String game=args[0];
   System.load(game+"/native/linux/libStarMadeNative64.so");
   ElementKeyMap.initializeData(new File(game+"/data/config/BlockConfig.xml"),false,game+"/data/config/BlockTypes.properties",null,false);
   int type=Integer.parseInt(args[1]), gen=Integer.parseInt(args[3]);
   long seed=Long.parseLong(args[2]);
   Thread.setDefaultUncaughtExceptionHandler((t,e)->{e.printStackTrace();});
   int[] bounds=java.util.Arrays.stream(args[6].split(",")).mapToInt(Integer::parseInt).toArray();
   blocks(type,gen,seed,Integer.parseInt(args[4]),Float.parseFloat(args[5]),bounds,null,(x,y,z,i,id,orientation,active)->{
     out.writeShort(x);out.writeShort(y);out.writeShort(z);out.writeShort(i);
     out.writeShort(id);out.writeByte(orientation);out.writeBoolean(active);
   });
   out.flush();
 }
 interface Sink { void write(int x,int y,int z,int i,short type,int orientation,boolean active)throws IOException; }
 static void blocks(int type,int gen,long seed,int side,float size,int[] bounds,Vector3i generatedSize,Sink sink)throws Exception{
   generate(type,gen,seed,side,size,bounds,generatedSize,sink,null);
 }
 static void generate(int type,int gen,long seed,int side,float size,int[] bounds,Vector3i generatedSize,Sink sink,DataOutputStream columns)throws Exception{
   // The preview JVM has no Universe constructor. Decorations (notably cactus
   // branches) use its static RNG. Seed per fragment so standalone LOD and
   // whole-sector previews agree regardless of face generation order.
   if(type==4 && gen==2){
     var random=Universe.class.getDeclaredField("random");
     random.setAccessible(true);
     random.set(null,new Random(seed));
   }
   var objects=new org.objenesis.ObjenesisStd();
   SegmentController rock=type==4 ? objects.newInstance(Planet.class) :
      type==8 ? objects.newInstance(PlanetIco.class) : objects.newInstance(FloatingRock.class);
   rock.setSegmentBuffer((SegmentBufferInterface)java.lang.reflect.Proxy.newProxyInstance(WorldBlocks.class.getClassLoader(),new Class[]{SegmentBufferInterface.class},(p,m,a)->null));
   rock.setSeed(seed);
   if(rock instanceof FloatingRock r){
     r.loadedGenSize=generatedSize;
     r.loadedMinPos=new Vector3i(-4,-4,-4);
     r.loadedMaxPos=new Vector3i(3,3,3);
   }
   if(type==8)((PlanetIco)rock).setSideId((byte)side);
   if(type==4)((Planet)rock).fragmentId=side;
   var earth=type==8 ? new TerrainGeneratorEarth(1337,400f):null;
   WorldCreatorFactory factory=type==4 ? planet(seed,gen,side,size) : type==8 ? null : type==1 ? (seed==0 || new Random(seed).nextInt(32)==0 ? new WorldCreatorShopMannedFactory(seed):new WorldCreatorShopFactory(seed)) :
    switch(gen){
     case 1->new WorldCreatorFloatingRockIcyFactory(seed);
     case 2->new WorldCreatorFloatingRockLavaFactory(seed);
     case 3->new WorldCreatorFloatingRockMineralFactory(seed);
     case 4->new WorldCreatorFloatingRockGoldyFactory(seed);
     case 5->new WorldCreatorFloatingRockRockyIceCoreFactory(seed);
     case 6->new WorldCreatorFloatingRockRockyPurpleFactory(seed);
     case 7->new WorldCreatorFloatingRockRockyMoreIceFactory(seed);
     default->new WorldCreatorFloatingRockRockyTempoFactory(seed);
    };
   RequestData request=columns!=null ? new SectorTerrain.Columns() : type==4 ? new RequestDataPlanet() : type==8 ? new RequestDataIcoPlanet() : new RequestDataAsteroid();
   int total=0;
   for(int x=bounds[0];x<=bounds[3];x++)for(int z=bounds[2];z<=bounds[5];z++)for(int y=bounds[1];y<=bounds[4];y++){
     RemoteSegment s=new RemoteSegment(rock);
     s.setPos(x*32,y*32,z*32);
     SegmentDataIntArray data=new SegmentDataIntArray(false);
     data.assignData(s);
     if(type!=4 || y==bounds[1])request.reset();
     if(type==8){
       Vector3i pos=new Vector3i();
       Icosahedron.segmentLowPoint(s.pos,pos);
       if(earth.isEmptyTerrain(pos.x,pos.y,pos.z))continue;
       Icosahedron.segmentHighPoint(s.pos,pos);
       int solid=earth.isSolidTerrain(pos.x,pos.y,pos.z);
       var structures=solid==-1 ? earth.generateSegment(s,request) : earth.generateSegmentUnderground(s,request,solid);
       if(structures!=null) structures.buildAll(s,(RequestDataIcoPlanet)request);
     }else factory.createWorld(rock,s,request);
     if(columns!=null){
       ((SectorTerrain.Columns)request).write(columns);
       break; // The factory computes all eight vertical subchunks in one call.
     }
     for(int i=0;i<32768;i++) if(data.getType(i)!=0){
       if(++total>1500000)throw new IOException("Terrain block budget exceeded");
       sink.write(x,y,z,i,data.getType(i),data.getOrientation(i),data.isActive(i));
     }
   }
 }
}

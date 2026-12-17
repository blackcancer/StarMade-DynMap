import java.io.*;
import java.util.Random;
import java.nio.file.*;
import javax.vecmath.Vector3f;
import com.bulletphysics.linearmath.Transform;
import org.schema.common.util.linAlg.Vector3i;
import org.schema.game.common.data.world.*;
import org.schema.game.common.data.element.ElementKeyMap;
import org.schema.game.client.view.cubes.shapes.BlockStyle;

// Stream just the exposed voxel faces. No persistence, simulation or game server.
public class SectorTerrain {
 static float setting(String key, float fallback) throws IOException {
   for(String line:Files.readAllLines(Path.of("server.cfg"))){
     String[] parts=line.split("=",2);
     if(parts[0].trim().equals(key))return Float.parseFloat(parts[1].split("//")[0].trim());
   }
   return fallback;
 }
 public static void main(String[] args)throws Exception{
   DataOutputStream out=new DataOutputStream(new BufferedOutputStream(System.out));
   System.setOut(System.err);
   String game=args[0];
   System.load(game+"/native/linux/libStarMadeNative64.so");
   ElementKeyMap.initializeData(new File(game+"/data/config/BlockConfig.xml"),false,game+"/data/config/BlockTypes.properties",null,false);
   long seed;
   try(DataInputStream in=new DataInputStream(new FileInputStream(args[1]))){seed=in.readLong();}
   Vector3i sector=new Vector3i(Integer.parseInt(args[2]),Integer.parseInt(args[3]),Integer.parseInt(args[4]));
   int kind=Integer.parseInt(args[5]),gen=Integer.parseInt(args[6]);
   Random r=new Random(seed+sector.code());
   boolean planet=kind==2;
   int radius=planet?Math.max(50,(int)(setting("PLANET_SIZE_MEAN_VALUE",100)+r.nextGaussian()*setting("PLANET_SIZE_DEVIATION_VALUE",35)/3.0)):0;
   if(radius>192)throw new IOException("Planet exceeds preview budget");
   int count=planet?12:kind==1?r.nextInt(8)+1:r.nextInt(2);
   var shape=new org.schema.game.common.data.Dodecahedron(radius);
   if(planet)shape.create();
   int max=(int)setting("ASTEROID_RADIUS_MAX",64);
   boolean columns=planet && args.length==8 && args[7].equals("columns1");
   out.writeInt(columns?0x57473100:count);
   if(columns)out.writeInt(radius/32);
   for(int side=0;side<count;side++){
     long local=r.nextLong();
     Transform t=new Transform();t.setIdentity();
     int d=radius/32;
     int[] bounds={-d,0,-d,d,3,d};
     Vector3i size=null;
     if(planet){
       t=shape.getTransform(side,t,.5f,.5f);
       Vector3f n=new Vector3f(t.origin);n.normalize();n.scale(7.6f);t.origin.add(n);
     }else{
       Random rock=new Random(local);
       size=new Vector3i(80+rock.nextInt(max),80+rock.nextInt(max),80+rock.nextInt(max));
       int b=(Math.max(size.x,Math.max(size.y,size.z))+31)/32;
       if(b>6)throw new IOException("Rock exceeds preview budget");
       bounds=new int[]{-b,-b,-b,b-1,b-1,b-1};
       t.origin.set(position(rock),position(rock),position(rock));
       var types=Sector.asteroidsByTemperature;
       float temp=new VoidSystem().getTemperature(sector);
       int index=temperatureIndex(temp);
       gen=types[Math.max(0,Math.min(types.length-1,index+rock.nextInt(5)-2))].ordinal();
     }
     for(int j=0;j<3;j++)for(int k=0;k<3;k++)out.writeFloat(t.basis.getElement(j,k));
     out.writeFloat(t.origin.x);out.writeFloat(t.origin.y);out.writeFloat(t.origin.z);
     if(columns){
       WorldBlocks.generate(4,gen,local,side,radius,bounds,null,null,out);
       out.flush();
       continue;
     }
     int w=(bounds[3]-bounds[0]+1)*32+2,h=(bounds[4]-bounds[1]+1)*32+2;
     short[] grid=new short[w*h*w];
     // A crossed block does not cover the soil or the adjacent decoration.
     byte[] pose=new byte[grid.length];
     final int[] start=bounds;
     WorldBlocks.blocks(planet?4:3,gen,local,side,radius,bounds,size,(x,y,z,i,type,orientation,active)->{
       int u=(x-start[0])*32+(i&31)+1;
       int v=(y-start[1])*32+((i>>5)&31)+1;
       int a=(z-start[2])*32+(i>>10)+1;
       int cell=(a*h+v)*w+u;
       grid[cell]=type;
       if(ElementKeyMap.getInfoFast(type).getBlockStyle()==BlockStyle.SPRITE){
         grid[cell]=(short)-type;
         pose[cell]=(byte)orientation;
       }
     });
     int[] delta={1,-1,w,-w,w*h,-w*h};
     for(int i=0;i<grid.length;i++)if(grid[i]!=0){
       int mask=0;
       for(int j=0;j<6;j++)if(grid[i+delta[j]]<=0)mask|=1<<j;
       if(mask==0)continue;
       out.writeShort(i%w+bounds[0]*32-17);
       out.writeShort(i/w%h+bounds[1]*32-17);
       out.writeShort(i/w/h+bounds[2]*32-17);
       out.writeShort(Math.abs(grid[i]));
       // Bit 7 announces one additional orientation byte. Solid cells stay at nine bytes.
       if(grid[i]<0){out.writeByte(mask|128);out.writeByte(pose[i]);}
       else out.writeByte(mask);
     }
     out.writeShort(Short.MIN_VALUE);
   }
   out.flush();
 }
 // RequestDataPlanet creates a 48x128x48 volume. Read just the central
 // 32x88x32 cells consumed by create32Chunk, before its repeated copies.
 static final class Columns extends org.schema.game.server.controller.RequestDataPlanet {
   final boolean[] crossed=new boolean[8192];
   Columns(){
     for(short id=1;id<crossed.length;id++)
       crossed[id]=ElementKeyMap.isValidType(id) && ElementKeyMap.getInfoFast(id).getBlockStyle()==BlockStyle.SPRITE;
   }
   @Override public void applyTo(Segment w) {}
   void write(DataOutputStream out)throws IOException{
     for(int z=8;z<40;z++)for(int x=8;x<40;x++){
       var column=segs[z/16*3+x/16].segmentData;
       int base=((z%16)*256+x%16)*3;
       int start=0,previous=0;
       for(int y=0;y<=88;y++){
         int value=0;
         if(y<88){
           var c=column[y/16];
           int i=base+(y%16)*48;
           short id=c.getType(i);
           value=crossed[id]?id|0x800000|(c.getOrientation(i)<<16):id;
         }
         if(value==previous)continue;
         if(previous!=0){
           out.writeByte(start+1);out.writeByte(y);
           out.writeShort(previous>65535?previous|0x8000:previous);
           if(previous>65535)out.writeByte(previous>>16);
         }
         previous=value;start=y;
       }
       out.writeByte(0);
     }
   }
 }
 static int temperatureIndex(float temp){
   var types=Sector.asteroidsByTemperature;
   int index=0;
   while(index<types.length && types[index].temperature<=temp)index++;
   return index;
 }
 static int position(Random r){return (int)((r.nextInt(1000)-500)*.7f);}
}

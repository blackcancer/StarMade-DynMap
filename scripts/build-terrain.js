import {execFileSync} from 'node:child_process';
import {mkdir,copyFile} from 'node:fs/promises';
import path from 'node:path';

export async function buildTerrain(game,output){
  await mkdir(path.join(output,'data'),{recursive:true});
  await copyFile(path.join(game,'data/IcoVectors.bin'),path.join(output,'data/IcoVectors.bin'));
  execFileSync('java',['-XX:-UsePerfData','com.sun.tools.javac.Main','-proc:none','-cp',
    path.join(game,'StarMade.jar')+path.delimiter+path.join(game,'lib','*'),'-d',output,'bin/WorldBlocks.java','bin/SectorTerrain.java']);
}

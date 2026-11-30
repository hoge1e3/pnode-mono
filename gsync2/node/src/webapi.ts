import { KeyPair } from './keypair.js';
import { ObjectEntry } from './objects.js';
import { asHash, APIConfig, Hash, PHPTimestamp, asFilePath, FilePath } from './types.js';
import { dateToPhpTimestamp, phpTimestampToDate, toBase64,join } from './util.js';
import * as fs from "fs";
export interface WebApiFactory<I,C,W extends WebApi<C>>{
  init(initializer:I): Promise<W>;
  load(config:C): Promise<W>;
}
const sym_spki=Symbol("SubjectPublicKeyInfo");
const sym_sign=Symbol("sign");
export type SubjectPublicKeyInfo=string&{[sym_spki]:true};
export type Signature=string&{[sym_sign]:true};
export interface Timeline{
  time:Date;
  hash:Hash;
  public_key: SubjectPublicKeyInfo;
  signature: Signature;
}
type RawTimeline={
  time:number;
  hash:string;
  public_key:string;
  signature:string;
};
export interface WebApi<C> {
  config: C;
  //createRepository(): Promise<{ repo_id: string }>;
  //setHead(branch: BranchName, current:Hash, next: Hash): Promise<void>;
  //addHead(branch: BranchName, next: Hash): Promise<void>;
  //hasHead(branch: BranchName): Promise<boolean>;
  //getHead(branch: BranchName): Promise<Hash|null>;
  uploadObjects(objects: ObjectEntry[]): Promise<Date>;
  //downloadSince(since?: Date): Promise<{objects:ObjectEntry[],newest:Date}>;
  downloadObjects(hashList: Hash[]): Promise<ObjectEntry[]>;
  getTimeLine(after:Date,before: Date):Promise<Timeline[]>;
  commit(hash:Hash):Promise<void>;
}
type Actions=/*"create"|*/"upload"|"download"|"timeline"|"commit";//get_head"|"set_head";
type StringifiedObject={ hash: Hash; content: string, mtime?:PHPTimestamp };
function keyDir():FilePath {
  const e=process.env;
  if (e.GSYNC_KEY_DIR) {
    return asFilePath(e.GSYNC_KEY_DIR);
  }
  const home=e.HOME||e.HOMEPATH;
  if (home) {
    const ssh=join(asFilePath(home),".ssh");
    if (fs.existsSync(ssh)) return ssh;
    return asFilePath(home);
  }
  return asFilePath("/");
}
export class PHPClientFactory implements WebApiFactory<string, APIConfig, PHPClient>{
  keyPair: CryptoKeyPair|null=null;
  async loadKeyPair():Promise<CryptoKeyPair>{
    if (this.keyPair)return this.keyPair;
    this.keyPair=await new KeyPair(keyDir()).loadOrGenerate();
    return this.keyPair;
  }
  async init(serverUrl:string) {
    return new PHPClient(serverUrl/*, repoId*/, await this.loadKeyPair());
  }
  async load({serverUrl/*, repoId, apiKey*/,}: APIConfig): Promise<PHPClient> {
    return new PHPClient(serverUrl/*, repoId*/, await this.loadKeyPair());
  }
}
async function post(serverUrl:string,action: Actions, data: any) {
  const response = await fetch(`${serverUrl}?action=${action}`, {
    method: "POST",
    body: JSON.stringify(data),
  });
  if (response.status !== 200) {
    throw new Error(await response.text());
  }
  return await response.json();
}
export class PHPClient implements WebApi<APIConfig> {
  config: APIConfig;
  constructor(
    public serverUrl: string,
    public keyPair: CryptoKeyPair,
    /*public repoId: string,
    public apiKey: string,*/
  ) {this.config={serverUrl,/*repoId,apiKey*/};}
  toString(){
    return `[${this.serverUrl}: `;//${this.repoId}]`;
  }
  private post(action: Actions, data: any) {
    return post(this.serverUrl, action,data); 
  }
  async uploadObjects(objects: ObjectEntry[]): Promise<Date> {
    const sObjects: StringifiedObject[] = 
        objects.map((entry)=>({
            hash: entry.hash,
            content: toBase64(entry.content)
        }));
    const data=await this.post("upload", {
      //repo_id: this.repoId,
      //api_key: this.apiKey,
      objects: sObjects,
    });
    return phpTimestampToDate(data.timestamp);
  }
  async downloadObjects(hashList: Hash[]): Promise<ObjectEntry[]> {
    const res = await this.post("download", {
      //repo_id: this.repoId,
      //api_key: this.apiKey,
      hash_list: hashList,
    });
    const sObjects=res.objects as StringifiedObject[];
    const objects: ObjectEntry[]=[];
    for (const { hash, content, mtime } of sObjects) {
      asHash(hash);
      const mtimed= mtime? phpTimestampToDate(mtime):new Date();
      objects.push({ hash, content: Buffer.from(content, 'base64'), mtime:mtimed });
    }
    return objects;
  }
  async getTimeLine(after:Date,before: Date):Promise<Timeline[]>{
    const res=await this.post("timeline", {
      after: dateToPhpTimestamp(after),
      before: dateToPhpTimestamp(before),
    });
    const rows=(res.timeline||[]) as RawTimeline[];
    return rows.map((row)=>({
      hash: asHash(row.hash),
      time: phpTimestampToDate(row.time as PHPTimestamp),
      public_key: row.public_key as SubjectPublicKeyInfo,
      signature: row.signature as Signature,
    }));
  }
  private async exportSPKIBase64():Promise<SubjectPublicKeyInfo> {
    const spki=await crypto.subtle.exportKey("spki", this.keyPair.publicKey);
    return Buffer.from(spki).toString("base64") as SubjectPublicKeyInfo;
  }
  private async signHashBase64(hash:Hash):Promise<Signature> {
    const sig=await crypto.subtle.sign(
      {name:"Ed25519"},
      this.keyPair.privateKey,
      Buffer.from(hash, "utf-8"),
    );
    return Buffer.from(sig).toString("base64") as Signature;
  }
  async commit(hash:Hash):Promise<void>{
    await this.post("commit", {
      hash,
      public_key: await this.exportSPKIBase64(),
      signature: await this.signHashBase64(hash),
    });
  }
}

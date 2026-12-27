import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const prefix = 'admission-documents/v1/';
const limit = 5 * 1024 * 1024;
let client;
function config() {
  const { EDNEX_STORAGE_ENDPOINT: endpoint, EDNEX_STORAGE_REGION: region, EDNEX_STORAGE_BUCKET: bucket, EDNEX_STORAGE_ACCESS_KEY: accessKeyId, EDNEX_STORAGE_SECRET_KEY: secretAccessKey } = process.env;
  if (!endpoint || !region || !bucket || !accessKeyId || !secretAccessKey) {
    const err = new Error('Permanent document storage is not configured. Contact your administrator.'); err.status = 503; throw err;
  }
  return { bucket, client: client ||= new S3Client({ endpoint, region, forcePathStyle: true, credentials: {accessKeyId, secretAccessKey}, requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED' }) };
}
export function detectFile(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12 || buffer.length > limit) return null;
  if (buffer.subarray(0,5).toString() === '%PDF-') return ['application/pdf','.pdf'];
  if (buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return ['image/png','.png'];
  if (buffer[0]===255 && buffer[1]===216 && buffer[2]===255) return ['image/jpeg','.jpg'];
  if (buffer.toString('ascii',0,4)==='RIFF' && buffer.toString('ascii',8,12)==='WEBP') return ['image/webp','.webp'];
  return null;
}
export async function persistDocument(buffer) {
  const type = detectFile(buffer);
  if (!type) { const err = new Error('Choose a valid PDF, JPEG, PNG or WebP file, up to 5 MB.'); err.status=400; throw err; }
  const {bucket,client} = config();
  const filename = randomUUID()+type[1];
  await client.send(new PutObjectCommand({Bucket:bucket,Key:prefix+filename,Body:buffer,ContentType:type[0],CacheControl:'private, no-store'}));
  return { filename, path:'/uploads/'+filename, size:buffer.length, mimetype:type[0] };
}
const cloudName = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|png|jpg|webp)$/i;
export async function discardNewDocument(filename) {
  if (!cloudName.test(filename)) return;
  const {bucket,client}=config();
  await client.send(new DeleteObjectCommand({Bucket:bucket,Key:prefix+filename}));
}
export async function readDocument(filePath) {
  const raw=String(filePath||'').split('?')[0].replace(/\\/g,'/');
  const name=path.posix.basename(raw);
  if (!name || name==='.' || name==='..' || !/^[a-zA-Z0-9_.-]+$/.test(name)) return null;
  if (cloudName.test(name)) {
    const {bucket,client}=config();
    try {
      const object=await client.send(new GetObjectCommand({Bucket:bucket,Key:prefix+name}));
      const buffer=Buffer.from(await object.Body.transformToByteArray());
      const type=detectFile(buffer);
      return type?{buffer,mimetype:type[0]}:null;
    } catch(error) {
      if(error.name!=='NoSuchKey' && error.$metadata?.httpStatusCode!==404) throw error;
    }
  }
  // Legacy (pre-cloud) files can only be read if the previous local file still exists.
  const root=path.resolve(process.cwd(),process.env.UPLOAD_DIR||'./uploads');
  const relative=raw.replace(/^\/?uploads\//,'');
  const candidate=path.resolve(root,relative);
  for (const location of [candidate,path.join(root,name)]) {
    if (!location.startsWith(root+path.sep)) continue;
    try {const buffer=await readFile(location); const type=detectFile(buffer); if(type)return {buffer,mimetype:type[0]};}
    catch(error){if(error.code!=='ENOENT'&&error.code!=='EISDIR')throw error;}
  }
  return null;
}
export function sendDocument(res,doc,filename,download=false) {
  res.set({'Content-Type':doc.mimetype,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"sandbox; default-src 'none'",'Content-Disposition':(download?'attachment':'inline')+'; filename="'+String(filename||'document').replace(/[^a-zA-Z0-9_.-]/g,'_').slice(0,120)+'"'});
  res.send(doc.buffer);
}
export async function serveCloudUpload(req,res,next) {
  const name=req.path.slice(1);
  if(!cloudName.test(name))return next();
  try {const doc=await readDocument('/uploads/'+name); if(!doc)return next(); sendDocument(res,doc,name);}
  catch(error){console.error('Document read failed:',error.name);res.status(503).json({success:false,message:'Document storage is temporarily unavailable.'});}
}

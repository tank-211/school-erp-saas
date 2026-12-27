import multer from 'multer';
import { persistDocument, discardNewDocument } from '../utils/documentStorage.js';
const max=5*1024*1024;
// Store before reporting upload success. No dependence on Render's temporary disk.
const storage={
  _handleFile(req,file,cb){
    const chunks=[]; let size=0, exceeded=false, finished=false;
    const done=(err,info)=>{if(!finished){finished=true;cb(err,info);}};
    file.stream.on('limit',()=>{exceeded=true;});
    file.stream.on('data',chunk=>{size+=chunk.length;if(size<=max)chunks.push(chunk);else exceeded=true;});
    file.stream.on('error',done);
    file.stream.on('end',async()=>{
      if(exceeded||file.stream.truncated)return done(new multer.MulterError('LIMIT_FILE_SIZE'));
      try{done(null,await persistDocument(Buffer.concat(chunks)));}
      catch(err){done(err);}
    });
  },
  _removeFile(req,file,cb){discardNewDocument(file.filename).then(()=>cb(null),cb);}
};
export default multer({
  storage,limits:{fileSize:max,files:20},
  fileFilter(req,file,cb){
    if(['application/pdf','image/jpeg','image/png','image/webp'].includes(file.mimetype))return cb(null,true);
    const err=new Error('Only PDF, JPEG, PNG and WebP are supported.');err.status=400;cb(err);
  }
});

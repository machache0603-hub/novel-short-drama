'use strict';
const path=require('node:path');
module.exports=function shared(name){
 try{return require(path.join(__dirname,'../shared',name));}
 catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;return require(path.join(__dirname,'../../../packages/canvas-protocol',name));}
};

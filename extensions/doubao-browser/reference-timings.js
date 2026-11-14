// 原生通道的封闭耗时投影；同名素材不参与身份判断，旧检查点不补造测量。
export function mergeReferenceTimings(before=[], after=[]) {
  const values=new Map()
  for(const value of [...before,...after]){
    if(!value||typeof value.assetId!=='string'||!/^[\w:-]{1,200}$/.test(value.assetId)||value.assetId==='0'||!/^[a-f0-9]{64}$/.test(value.sha256||'')||!Number.isInteger(value.referenceIndex)||value.referenceIndex<0||value.referenceIndex>10||!Number.isSafeInteger(value.bytes)||value.bytes<1||value.bytes>30*1024*1024)continue
    const old=values.get(value.referenceIndex)
    if(old&&(old.assetId!==value.assetId||old.sha256!==value.sha256||old.bytes!==value.bytes))continue
    const next={assetId:value.assetId,sha256:value.sha256,referenceIndex:value.referenceIndex,bytes:value.bytes}
    for(const key of ['authorizationMs','serverUploadMs','bindingMs'])if(Number.isSafeInteger(value[key])&&value[key]>=0&&value[key]<=86400000)next[key]=value[key]
    values.set(value.referenceIndex,{...next,...old})
  }
  return [...values.values()].sort((a,b)=>a.referenceIndex-b.referenceIndex)
}

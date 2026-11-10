import { useState, useSyncExternalStore } from 'react'
import { createBatchPreferenceStore, inferBatchPreferences } from './batchPreferences'
import type { FlowNode } from './types'

export function useBatchPreferences(owner:number|undefined,workflow:string,group:string,nodes:FlowNode[],enabled:boolean){
  const scope=`${enabled?owner:''}\n${workflow}\n${group}`
  function create(){
    let storage:Storage|undefined
    try{storage=window.localStorage}catch{/* 当前会话仍可使用设置。 */}
    return {scope,store:createBatchPreferenceStore(enabled?owner:undefined,workflow,group,inferBatchPreferences(group?nodes:[]),storage)}
  }
  // Only initialize on a scope change; progress updates must not reset edited settings.
  const [selection,setSelection]=useState(create)
  let current=selection
  if(selection.scope!==scope){current=create();setSelection(current)}
  const store=current.store
  const snapshot=useSyncExternalStore(store.subscribe,store.snapshot)
  return {...snapshot,patch:store.patch,copyToGroup:store.copyToGroup}
}

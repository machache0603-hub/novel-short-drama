(function(root,factory){const value=factory();if(typeof module==='object'&&module.exports)module.exports=value;else root.CanvasWorkerRuntime=value;})(globalThis,function(){
  'use strict';
  const stopped=()=>Object.assign(Error('stopped'),{reason:'stopped'});
  const clock=()=>globalThis.performance?.now()??Date.now();

  // 仅限当前任务；清理、安装保护和恢复继续直接查询服务器，不借用此短期缓存。
  function createJobState({job,getJob,signal,onValue=()=>{},onStopped=()=>{},now=clock,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),setTimer=setTimeout,clearTimer=clearTimeout}){
    let latest,pending,expires=0,lastRead=-Infinity,fault,terminal=false,closed=false,phase=job.phase,timer,keepAlive;
    const period=()=>latest?.paused?1000:phase==='generating'?5000:2000;
    const check=()=>{signal?.throwIfAborted();if(terminal||closed)throw stopped();if(fault)throw fault;};
    const schedule=()=>{
      clearTimer(timer);
      if(!closed&&!terminal&&!signal?.aborted)timer=setTimer(()=>{void get().catch(()=>{});},period());
    };
    function get(fresh=false){
      if(closed||terminal)return Promise.reject(stopped());
      if(pending)return pending;
      if(!fresh&&!fault&&latest&&now()<expires)return Promise.resolve(latest);
      lastRead=now();
      pending=Promise.resolve().then(()=>{signal?.throwIfAborted();return getJob();}).then(value=>{
        latest=value;fault=undefined;
        terminal=!value||value.id!==job.id||value.attempt!==job.attempt||['stopped','done','failed','attention','review'].includes(value.phase)||value.stopRequested===true;
        onValue(value);
        if(terminal&&(!value||value.id!==job.id||value.attempt!==job.attempt||value.phase!=='done'))onStopped(value);
        expires=now()+period();return value;
      }).catch(error=>{fault=error;throw error;}).finally(()=>{pending=undefined;schedule();});
      return pending;
    }
    schedule();
    const heartbeat=()=>{
      if(closed||terminal||signal?.aborted)return;
      if(now()-lastRead>=20000)void get().catch(()=>{});
      keepAlive=setTimer(heartbeat,20000);
    };
    keepAlive=setTimer(heartbeat,20000);
    const abort=()=>{clearTimer(timer);clearTimer(keepAlive);};
    signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted)abort();
    const guard=async()=>{
      check();let value=await get();
      while(value?.paused&&!terminal){await sleep(1000);signal?.throwIfAborted();value=await get();}
      check();return value;
    };
    return {
      get,
      local(){check();if(latest?.paused)return guard();},
      guard,
      phase(value){if(value!==phase){phase=value;expires=Math.min(expires,now()+period());schedule();}},
      async close(){closed=true;abort();signal?.removeEventListener('abort',abort);await pending?.catch(()=>{});},
    };
  }

  // 本机仍按顺序先落盘再上报；网络最多一份不可变事件在途，排队项合并为最新累积快照。
  // 写意图必须等待服务器确认包含原意图的快照后才能继续。
  function createPersistence({writeLocal,report,setTimer=setTimeout,clearTimer=clearTimeout,delayMs=100}){
    let localQueue=Promise.resolve(),pending,inflight,timer,closed=false,fault;
    let sequence=0,confirmed=0,localSignature='',confirmedSignature='';
    let waiters=[];
    const poison=error=>{fault ||= error;clearTimer(timer);for(const waiter of waiters)waiter.reject(fault);waiters=[];};
    const check=()=>{if(fault)throw fault;if(closed)throw stopped();};
    // 后续累积检查点可以推进回执阶段，但不得丢弃或替换原意图身份及字段。
    const referencePhases=['intent','uploaded','register_intent','registered'];
    const contains=(value,expected,keys=[])=>{
      if(expected===null||typeof expected!=='object'){
        if(keys.length===3&&keys[0]==='references'&&keys[2]==='phase'){
          const before=referencePhases.indexOf(expected),after=referencePhases.indexOf(value);
          if(before>=0)return after>=before;
        }
        return value===expected;
      }
      if(!value||typeof value!=='object'||Array.isArray(value)!==Array.isArray(expected))return false;
      return Object.keys(expected).every(key=>contains(value[key],expected[key],[...keys,key]));
    };
    const wait=(seq,checkpoint)=>{
      if(fault)return Promise.reject(fault);
      if(seq<=confirmed)return Promise.resolve();
      return new Promise((resolve,reject)=>waiters.push({seq,checkpoint,resolve,reject}));
    };
    function pump(){
      clearTimer(timer);timer=undefined;
      if(inflight||closed||fault||!pending)return;
      const value=pending;pending=undefined;
      inflight=Promise.resolve().then(()=>report(value.event)).then(()=>{
        const completed=waiters.filter(waiter=>waiter.seq<=value.seq);
        if(completed.some(waiter=>waiter.checkpoint&&!contains(value.event.checkpoint,waiter.checkpoint)))throw Object.assign(Error('storage_unknown'),{reason:'storage_unknown'});
        confirmed=value.seq;confirmedSignature=value.signature;
        waiters=waiters.filter(waiter=>waiter.seq>confirmed);
        for(const waiter of completed)waiter.resolve();
      }).catch(poison).finally(()=>{inflight=undefined;if(pending&&!closed&&!fault)pump();});
    }
    const persist=(event,{confirm=false,failure}={})=>{
      const snapshot=structuredClone(event),signature=JSON.stringify(snapshot,(_key,value)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b))):value);
      const local=localQueue.then(async()=>{
        check();
        if(signature===confirmedSignature&&!pending&&!inflight)return confirmed;
        if(signature!==localSignature){
          await writeLocal(snapshot,failure);
          localSignature=signature;sequence++;
          pending={event:snapshot,signature,seq:sequence};
        }
        if(!confirm&&!timer&&!inflight)timer=setTimer(pump,delayMs);
        return sequence;
      });
      localQueue=local.then(()=>{},poison);
      return local.then(seq=>{
        if(!confirm)return;
        const acknowledged=wait(seq,snapshot.checkpoint);pump();return acknowledged;
      });
    };
    async function flush(){await localQueue;check();const acknowledged=wait(sequence);pump();await acknowledged;}
    return {persist,flush,
      async close({flushPending=false}={}){
        if(flushPending)await flush();
        closed=true;clearTimer(timer);pending=undefined;
        for(const waiter of waiters)waiter.reject(fault||stopped());waiters=[];
        await localQueue;clearTimer(timer);pending=undefined;await inflight;
      },
    };
  }
  return {createJobState,createPersistence};
});

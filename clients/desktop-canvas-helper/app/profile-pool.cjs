'use strict';
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Store, readJson, writeJson } = require('./storage.cjs');
const { LocalProfiles } = require('./local-profiles.cjs');

// 调度状态和物理配置均先持久保存，再启动页面。每份配置独立持有任务登记。
class ProfilePool {
  constructor({ root, connection, safeStorage, scheduler, client, run, pages, enabled, control, startFence, onState = () => {}, capacity = 3 }) {
    this.root = path.resolve(root);
    this.connection = connection;
    this.safeStorage = safeStorage;
    this.scheduler = scheduler;
    this.client = client;
    this.run = run;
    this.enabled = enabled;
    this.onState = onState;
    this.control=control;this.startFence=startFence;this.connectionState='active';this.checkedConnectionAt=0;
    this.capacity = capacity;
    this.profiles = new LocalProfiles(path.join(this.root,'profiles'));
    this.pages = typeof pages==='function'?pages(this.profiles):pages;
    this.workers = new Map();
    this.busy = false;
    this.state = null;
    this.initialized=false;
    this.initialization=null;
    this.queue = Promise.resolve();
  }
  get activeCount() { return [...this.workers.values()].reduce((sum,w)=>sum+w.runner.active.size,0); }
  get claiming() { return [...this.workers.values()].some(w=>w.runner.claiming); }
  get updateJobs() { return [...this.workers.values()].flatMap(w=>[...w.runner.active.values()].map(state=>({jobId:state.job.id,attempt:state.job.attempt,title:state.job.title,runtime:this.connection.runtime,connectionName:this.connection.name}))); }
  updateSources(options) { return require('./update-sources.cjs').readPoolUpdateSources(this, options); }
  get unsettled() { return !this.initialized || !this.state || !!this.state.intent || Object.values(this.state.sessions).some(p=>!p.closed&&!this.workers.has(p.id)) || [...this.workers.values()].some(w=>w.runner.claiming||this.scheduler.pendingJobs(w.config).length||w.config.scheduler?.claim); }
  save() {
    const snapshot=structuredClone(this.state);
    const operation=this.queue.then(()=>writeJson(path.join(this.root,'pool.json'),snapshot));
    this.queue=operation.catch(()=>{});
    return operation;
  }
  async initialize() {
    if(this.initialization)return this.initialization;
    if(this.initialized)return;
    const operation=this.initializeState();this.initialization=operation;
    try{await operation;this.initialized=true;}finally{this.initialization=null;}
  }
  async initializeState(){
    const remote = await this.client(this.connection).profiles();
    let state = await readJson(path.join(this.root,'pool.json'));
    if (!state) {
      // 丢失本地状态时只能恢复有完整配置和登记的原会话，不能换身份代做。
      for (const session of remote.sessions || []) if (!session.closed) await this.profiles.load(session.id);
      state = { schemaVersion:1,deviceId:this.connection.deviceId,sequence:remote.sequence,sessions:Object.fromEntries((remote.sessions||[]).filter(p=>!p.closed).map(p=>[p.id,p])),capacity:this.capacity };
    }
    if (state.schemaVersion!==1 || state.deviceId!==this.connection.deviceId || !Number.isSafeInteger(state.sequence) || !state.sessions || typeof state.sessions!=='object' || Array.isArray(state.sessions) || !Number.isInteger(state.capacity)||state.capacity<1||state.capacity>16) throw Error('profile_storage_unavailable');
    this.state=state;
    this.capacity=state.capacity;
    // 清理确认后、移除本机登记前崩溃时，先合并原服务端终态再恢复工作器。
    for(const profile of remote.sessions||[])if(state.sessions[profile.id])state.sessions[profile.id]=profile;
    await this.save();
    for (const session of Object.values(state.sessions)) if (!session.closed) await this.worker(session);
  }
  async worker(session) {
    if (this.workers.has(session.id)) return this.workers.get(session.id);
    const existing=await readJson(this.profiles.file(session.id));
    const profile = existing ? await this.profiles.load(session.id) : await this.profiles.create(this.connection.runtime,session.id);
    if(profile.cleared&&!session.closed)throw Error('profile_identity_conflict');
    const store = new Store(path.join(this.root,'executors',session.id),this.safeStorage);
    let config = await store.config();
    if (!config.scheduler) {
      // 已绑定远端任务但本地执行登记丢失时，拒绝替代原工作器。
      if (Object.keys(profile.jobs).length) throw Error('profile_storage_unavailable');
      config={...this.connection,scheduler:{sessionId:session.id,workerId:randomUUID(),pending:{},attempts:session.attempts,retired:session.retired===true}};
      await store.saveConfig(config);
    }
    if (config.deviceId!==this.connection.deviceId||config.scheduler.sessionId!==session.id||config.baseUrl!==this.connection.baseUrl) throw Error('profile_identity_conflict');
    const worker={config,store,profile,heldTargets:new Map(),runner:null};
    const registry=this.scheduler.createRegistry({read:()=>store.config(),write:async value=>{await store.saveConfig(value);worker.config=value;}});
    await registry.initialize();
    const submitted=registry.submitted;
    registry.submitted=async job=>{await submitted(job);await this.profiles.submitted(session.id,job);};
    worker.registry=registry;
    const api=()=>this.client(worker.config);
    worker.runner=this.scheduler.createRunner({registry,
      claim:intent=>api().claimNext(intent),
      enabled:()=>this.enabled()&&this.connectionState==='active'&&!!this.state.sessions[session.id]&&!this.state.sessions[session.id].closed&&!worker.profile.cleaning,
      run:async(job,active)=>{
        try{await this.profiles.bind(session.id,job);}catch(error){await api().event(job.id,job.attempt,{phase:'attention',reason:'storage_unknown'}).catch(()=>{});throw error;}
        return this.run({job,active,api:api(),sessionId:session.id,registry,store,heldTargets:worker.heldTargets,createAccount:(...args)=>this.pages.open(worker.profile,...args)});
      },
      reconcile:()=>this.scheduler.reconcileJobs({connection:worker.config,active:worker.runner.active,registry,getJob:job=>api().getJob(job.id,job.attempt),cleanup:async job=>{
        const page=worker.heldTargets.get(this.scheduler.key(job));
        if(page&&!page.isDestroyed())await page.close();
        worker.heldTargets.delete(this.scheduler.key(job));
        await store.clearMedia(job);
      }}),
      onState:()=>this.report(),
    });
    this.workers.set(session.id,worker);
    return worker;
  }
  report(reason) {
    if (!this.state) {this.onState({activeCount:this.activeCount,capacity:this.capacity,connectionState:this.connectionState,...(reason?{reason}:{})});return;}
    const sessions=Object.values(this.state.sessions);
    this.onState({activeCount:this.activeCount,capacity:this.capacity,profileCount:sessions.length,activeProfileCount:sessions.filter(p=>!p.closed&&(!p.retryHoldUntil||p.retryJobId)).length,retainedCount:sessions.filter(p=>!p.closed&&p.retryHoldUntil&&!p.retryJobId).length,retiredCount:sessions.filter(p=>p.retired).length,unconfirmed:this.unsettled,connectionState:this.connectionState,...(reason?{reason}:{})});
  }
  async cleanup(session) {
    const worker=this.workers.get(session.id);
    if (!worker || worker.runner.active.size || worker.runner.claiming || worker.config.scheduler?.claim) return;
    const api=this.client(worker.config);
    let permission;
    await this.profiles.clear(session.id,{
      permit:async id=>{permission=await api.cleanupProfile(id);return permission;},
      getJob:job=>api.getJob(job.id,job.attempt),
      hasActive:()=>worker.runner.active.size>0||worker.runner.claiming||!!worker.config.scheduler?.claim,
      closePages:async()=>{
        for(const page of worker.heldTargets.values())if(!page.isDestroyed())await page.close();
        worker.heldTargets.clear();
        await this.pages.close(session.id);
      },
      clearBrowserData:profile=>this.pages.clear(profile),
      acknowledge:id=>api.cleanupProfile(id,true),
    });
    for(const pending of this.scheduler.pendingJobs(worker.config))await worker.registry.release(await api.getJob(pending.id,pending.attempt));
    delete this.state.sessions[session.id];
    this.workers.delete(session.id);
    await this.save();
  }
  async tick() {
    if(this.busy)return;
    this.busy=true;
    try {
      if(this.control&&Date.now()-this.checkedConnectionAt>=12000){
        this.checkedConnectionAt=Date.now();
        try{const state=await this.control(this.connection).inspect();this.connectionState=state.state;}
        catch(error){if(error?.code==='connection_expired')this.connectionState='expired';else if(error?.code!=='connection_control_unavailable')throw error;}
        if(['revoked','expired'].includes(this.connectionState)){await this.stopLocal();this.report('connection_revoked');return;}
      }
      if(['revoked','expired'].includes(this.connectionState))return;
      await this.initialize();
      const api=this.client(this.connection),remote=await api.profiles();
      let cleanupWaiting=false;
      for(const profile of remote.sessions||[]){
        if(this.state.sessions[profile.id])this.state.sessions[profile.id]=profile;
      }
      await this.save();
      for(const profile of Object.values(this.state.sessions)) {
        const worker=await this.worker(profile);
        // 即使暂停新领取，已确认完成的原任务仍可只读核对与回收。
        await this.scheduler.reconcileJobs({connection:worker.config,active:worker.runner.active,registry:worker.registry,getJob:job=>this.client(worker.config).getJob(job.id,job.attempt),cleanup:async job=>{
          const page=worker.heldTargets.get(this.scheduler.key(job));if(page&&!page.isDestroyed())await page.close();
          worker.heldTargets.delete(this.scheduler.key(job));await worker.store.clearMedia(job);
        }});
        if(profile.retired||profile.closed||profile.retryHoldUntil&&Date.parse(profile.retryHoldUntil)<=Date.now())await this.cleanup(profile).catch(error=>{if(!['profile_not_reclaimable','profile_active'].includes(error.message))cleanupWaiting=true;});
        else if(!worker.runner.active.size&&!worker.runner.claiming&&!worker.config.scheduler?.claim&&!this.scheduler.pendingJobs(worker.config).length)await this.pages.close(profile.id).catch(()=>{cleanupWaiting=true;});
      }
      if(this.enabled()&&this.connectionState==='active'){
        // Retained idle profiles use disk only. An explicit retry waits for an
        // execution slot; it cannot increase the configured parallel capacity.
        const selected=new Set([...this.workers.values()].filter(w=>w.runner.active.size||w.runner.claiming));
        const eligible=[...this.workers.entries()].filter(([id])=>{
          const p=this.state.sessions[id];return p&&!p.closed&&(!p.retryHoldUntil||p.retryJobId);
        }).sort(([a],[b])=>Number(!!this.state.sessions[b].retryJobId)-Number(!!this.state.sessions[a].retryJobId));
        for(const [,worker] of eligible)if(selected.size<this.capacity)selected.add(worker);
        for(const worker of selected)await worker.runner.tick().catch(()=>this.report('profile_waiting'));
        while(Object.values(this.state.sessions).filter(p=>!p.closed&&(!p.retryHoldUntil||p.retryJobId)).length<this.capacity&&this.enabled()){
          this.state.intent||={requestId:randomUUID(),sequence:this.state.sequence+1};
          await this.save();
          const profile=await api.acquireProfile({...this.state.intent,capacity:this.capacity});
          if(!profile){delete this.state.intent;await this.save();break;}
          if(profile.closed||profile.profileSequence!==this.state.intent.sequence||profile.createRequestId!==this.state.intent.requestId)throw Error('profile_identity_conflict');
          await this.profiles.create(this.connection.runtime,profile.id);
          this.state.sessions[profile.id]=profile;
          this.state.sequence=profile.profileSequence;
          delete this.state.intent;
          await this.save();
          await (await this.worker(profile)).runner.tick();
        }
      }
      this.report(cleanupWaiting?'profile_cleanup_pending':undefined);
    } finally {this.busy=false;}
  }
  async setCapacity(value) {
    if(!Number.isInteger(value)||value<1||value>16)throw Error('invalid_profile_capacity');
    await this.initialize();this.capacity=value;this.state.capacity=value;await this.save();this.report();
  }
  abort(){for(const worker of this.workers.values())worker.runner.abort();}
  async startConnection(){const operation=async assertCurrent=>{if(this.control){const status=await this.control(this.connection).start();assertCurrent();if(status.state!=='active')throw Error('connection_expired');this.connectionState='active';this.checkedConnectionAt=Date.now();}};return this.startFence?this.startFence.run(operation):operation(()=>{});}
  async stopLocal(){
    this.abort();
    for(const [id,worker] of this.workers){
      for(const item of worker.runner.active.values())if(item.target&&!item.target.isDestroyed())await Promise.resolve(item.target.close()).catch(()=>{});
      for(const page of worker.heldTargets.values())if(!page.isDestroyed())await Promise.resolve(page.close()).catch(()=>{});
      worker.heldTargets.clear();await this.pages.close?.(id).catch(()=>{});
    }
  }
  async flush(){await this.queue;for(const worker of this.workers.values())await worker.registry.change(()=>{});}
  async inspect(id){
    await this.initialize();
    const session=id?this.state.sessions[id]:Object.values(this.state.sessions).find(p=>!p.closed&&!p.cleaning);
    if(!session)throw Error('profile_not_found');
    const profile=await this.profiles.load(session.id);
    const worker=await this.worker(session),pending=this.scheduler.pendingJobs(worker.config)[0]||Object.values(profile.jobs).at(-1);
    const checkpoint=pending?await worker.store.checkpoint(pending):null;
    const conversation=/^[\w-]{1,128}$/.test(checkpoint?.conversationId||'')?checkpoint.conversationId:'';
    return this.pages.open(profile,true,'https://www.doubao.com/chat/'+conversation);
  }
}

module.exports={ProfilePool};

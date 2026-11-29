// Separate creation, inspection and sharing surfaces for immutable named plans.
(function (win) {
    'use strict';
    const t = (key, params) => win.i18n.t(`planDialog.${key}`, params || {});
    const node = (tag, className, text) => {
        const el = document.createElement(tag); el.className = className || '';
        if (text !== undefined) el.textContent = text;
        return el;
    };
    const recordLabel = (title, id, peerIds = []) => win.RecordLabel.label(title, id, peerIds);
    const recordBadge = (id, peerIds = []) => win.RecordLabel.badge(document, id, peerIds);
    const designId = record => win.DesignSync.publishedCid(record) || record?.proposalId || record?.id || '';
    function appendRecordLabel(parent, title, id, peerIds = []) {
        parent.append(document.createTextNode(title || t('untitledDesign')));
        if (id) parent.append(document.createTextNode(' '), recordBadge(id, peerIds));
        return parent;
    }
    const normalizedName = value => String(value || '').trim().replace(/\s+/gu, ' ').toLowerCase();
    const button = (label, run, primary = false) => {
        const el = node('button', `btn${primary ? ' btn-primary' : ''}`, label); el.type = 'button';
        el.addEventListener('click', async () => {
            if (win.BusyControl.isBusy(el)) return;
            try { await win.BusyControl.track(el, async()=>{
                await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
                return run();
            }); }
            catch (error) { win.showStyledAlert(error.message); }
        });
        return el;
    };
    function closeContexts() { win.ClickStack?.close(); win.ThreeClickStack?.close(); }
    function openDialog(title, body, actions = [], size = 'sm') {
        return win.CbDialog.open({ title, size, className:'plan-dialog', body, actions, autoCloseActions:false });
    }
    function memberList(row, { scrollable = false, labelledBy = '' } = {}) {
        const list = node('ul', `plan-dialog__members${scrollable ? ' plan-share__members' : ''}`);
        if (scrollable) {
            list.tabIndex = 0;
            if (labelledBy) list.setAttribute('aria-labelledby', labelledBy);
        }
        const peerIds = row.designs.map(member => member.cid);
        row.designs.forEach(member => list.append(appendRecordLabel(node('li'), member.content.title, member.cid, peerIds)));
        return list;
    }
    // A plan's designs are ticked in Lists → Designs, where they show on the map (ListsPanel.
    // choosePlanDesigns); this dialog names the plan and saves it. `members` are the designs chosen
    // there, or with `base` (a revision) its designs plus `add`, until they are changed there.
    async function create({ members = null, base = null, add = null } = {}) {
        closeContexts();
        const baseRow = base ? await win.PlanWorkspace.resolve(base) : null;
        const sources = new Map();
        const chosen = members || [...(baseRow ? win.PlanComposition.localRecords(baseRow, { apiBase:win.DesignSync.apiBase() }) : []), ...(add ? [add] : [])];
        for (const record of chosen) sources.set(win.DesignRecord.cidOf(record), record);
        if (!sources.size) return win.ListsPanel.choosePlanDesigns({ base });
        const selected = new Set(sources.keys());
        const body = node('form', 'plan-composer');
        const view = structuredClone(baseRow?.content.view || win.MapShare.capture(win));
        const nameLabel = node('label', 'plan-dialog__field', t('name'));
        const name = node('input'); name.type='text'; name.required=true; name.maxLength=win.PlanRecord.MAX_TITLE;
        const duplicateId = `plan-name-advisory-${Date.now()}`;
        const duplicate = node('p', 'plan-dialog__duplicate'); duplicate.id = duplicateId; duplicate.setAttribute('role', 'status'); duplicate.hidden = true;
        name.value=baseRow?.content.title || ''; name.setAttribute('aria-describedby', duplicateId); nameLabel.append(name, duplicate); body.append(nameLabel);
        if (baseRow) body.append(node('p','sheet-note',t('revisionHint')));
        const count=node('p','plan-dialog__count'); body.append(count);
        const list=node('ul','plan-dialog__members'); body.append(list);
        // Back to the Lists, with these designs ticked and on the map.
        const change=button(t('changeDesigns'),async()=>{
            dialog.close(); await win.ListsPanel.choosePlanDesigns({ members:[...sources.values()], base:baseRow });
        });
        change.dataset.planChangeDesigns=''; body.append(change);
        if(view.mode !== '2d') {
            const options=node('div','plan-dialog__view');
            const option=(key, title, checked)=>{
                const label=node('label'), input=node('input');input.type='checkbox';input.checked=checked;
                input.dataset.planView=key;label.append(input,document.createTextNode(title));options.append(label);return input;
            };
            const camera=view.camera;
            if(camera)option('camera',win.i18n.t('proposals.share.view.camera'),true).addEventListener('change',event=>{view.camera=event.target.checked?camera:null;});
            option('rotate',win.i18n.t('proposals.share.view.rotate'),view.rotate===true).addEventListener('change',event=>{view.rotate=event.target.checked;});
            options.append(node('small','sheet-note',win.i18n.t('proposals.share.view.rotateHint')));body.append(options);
        }
        // The street codes the plan claims to respect (plan-record.js codes): those of the city's
        // planning rule sets, and any the revision already claims. A claim; agreements check it.
        const claimed=new Map((baseRow?.content.codes||[]).map(code=>[`${code.id}@${code.version}`,code]));
        const city=view.city||win.CityConfigManager?.getCurrentCityId?.()||null;
        const offered=new Map([...(win.BuildingEligibility?.forCity(win.CityConfigManager?.getCityConfig?.(city)?.planning?.ruleSetIds||[],{kind:'street-code'})||[])
            .map(set=>[`${set.id}@${set.version}`,{id:set.id,version:set.version}]),...claimed]);
        if(offered.size){
            const codes=node('fieldset','plan-dialog__codes');codes.append(node('legend','',t('codes')),node('p','sheet-note',t('codesHint')));
            for(const [key,code] of offered){
                const label=node('label','plan-dialog__code'),input=node('input');input.type='checkbox';input.checked=claimed.has(key);input.dataset.planCode=key;
                input.addEventListener('change',()=>{if(input.checked)claimed.set(key,code);else claimed.delete(key);});
                const known=win.BuildingEligibility?.get(code.id,code.version);
                label.append(input,document.createTextNode(` ${known?win.i18n.t(`planningViews.eligibility.${`set.${code.id}`}`):code.id} (${code.version})`));codes.append(label);
            }
            body.append(codes);
        }
        const status=node('p','plan-dialog__status'); status.setAttribute('role','status'); body.append(status);
        const footer=node('div','cb-actions plan-dialog__footer');
        let dialog;
        const save=button(t(baseRow ? 'saveRevision' : 'createPlan'), async () => {
            // A plan's designs stand together: the ones held here are applied together, virtually
            // (PlanWorkspace.trial), and a plan in which any would not stand is not saved.
            const stored=new Map();
            for(const record of win.proposalStorage.getAllProposals()){
                try{const cid=win.DesignRecord.cidOf(record);if(!stored.has(cid)||win.isApplied(record))stored.set(cid,record);}catch(_){/* an incomplete draft is no member */}
            }
            const held=[...selected].map(cid=>stored.get(cid)||win.DesignSync.localCopyOf(cid)).filter(Boolean);
            if(held.length>1){
                const {fallen}=await win.PlanWorkspace.trial(held.map(record=>String(record.proposalId)));
                if(fallen.length){
                    status.textContent=t('cannotStand',{titles:held.filter(record=>fallen.includes(String(record.proposalId))).map(record=>`“${record.title||t('untitledDesign')}”`).join(', ')});
                    return;
                }
            }
            // Members kept from the base revision keep their construction windows.
            const row=win.PlanComposition.create(name.value,[...selected].map(cid=>sources.get(cid)),view,baseRow?.content.schedule,[...claimed.values()]);
            if (!win.SharedPlanSession?.saveLocalRevision(baseRow,row)) win.PlanWorkspace.save(row);
            dialog.close();
            await win.ClickStack.showPlan(row, { designs: win.PlanComposition.localRecords(row, { apiBase: win.DesignSync.apiBase() }), draft: !row.published });
        },true);
        const cancel=button(t('cancel'),()=>dialog.close()); footer.append(cancel,save); body.append(footer);
        const update=()=>{
            count.textContent=t('selected',{count:selected.size});save.disabled=!name.value.trim()||!selected.size;
            const duplicateRows = normalizedName(name.value) ? win.PlanWorkspace.list().filter(row => row.cid !== baseRow?.cid
                && normalizedName(row.content?.title) === normalizedName(name.value)) : [];
            duplicate.replaceChildren(); duplicate.hidden = !duplicateRows.length;
            if (duplicateRows.length) {
                duplicate.append(document.createTextNode(t('duplicateName')));
                const peerIds = duplicateRows.map(row => row.cid);
                for (const row of duplicateRows) duplicate.append(document.createTextNode(' '), recordBadge(row.cid, peerIds));
            }
        };
        const render=()=>{
            list.replaceChildren();
            const peerIds = [...sources.values()].map(designId);
            for (const record of sources.values()) {
                const item=appendRecordLabel(node('li'), record.title, designId(record), peerIds);
                item.append(node('small','',win.getProposalGoalLabel?.(record.goal)||record.goal));list.append(item);
            }
            update();
        };
        name.addEventListener('input',update);
        body.addEventListener('submit',event=>{event.preventDefault();if(!save.disabled)save.click();});
        dialog=openDialog(t(baseRow?'editPlan':'createPlan'),body,[],'md');render();name.focus();return dialog;
    }
    async function addDesign(id) {
        const record=win.proposalStorage.getProposal(id);if(!record)throw new Error(t('designMissing'));
        const plans=win.PlanWorkspace.list();
        if(!plans.length)return create({add:record});
        const planIds = plans.map(plan => plan.cid);
        const chosen=await win.CbDialog.choice(t('choosePlan'),[
            {value:'new',label:t('newPlan'),primary:true},...plans.map(plan=>({value:plan.cid,label:recordLabel(plan.content.title, plan.cid, planIds)})),
            {value:'cancel',label:t('cancel')}
        ],{title:t('addToPlan')});
        if(!chosen||chosen==='cancel')return null;
        return create({base:chosen==='new'?null:plans.find(plan=>plan.cid===chosen),add:record});
    }
    async function share(plan, members=[]) {
        const exact=await win.PlanWorkspace.resolve(plan,members);closeContexts();
        // A public link must never silently keep the older plan after its applied local designs
        // have moved on. Recompose only through ordinary revision/rebind lineage; snapshot
        // members that are absent here stay exactly as saved, and copies are not successors.
        const carried=win.PlanComposition.localRecords(exact,{apiBase:win.DesignSync.apiBase()});
        const compose=()=>{
            const current=win.SharedPlanSession.currentMembers(exact,win.proposalStorage.getAllProposals(),{fallbackMembers:carried});
            const changed=current.filter((member,index)=>win.DesignRecord.cidOf(member)!==exact.designs[index].cid).length;
            // Do not reserialize an unchanged immutable snapshot: old view fields and its CID stay exact.
            const membersWithSources=current.map((member,index)=>member.planFileSource ? member : {
                ...member,...(exact.designSources?.[exact.designs[index].cid] ? {planFileSource:exact.designSources[exact.designs[index].cid]} : {})
            });
            const row=changed?win.SharedPlanSession.composeCurrentPlan(exact,membersWithSources):exact;
            if(changed)win.PlanWorkspace.save(row);
            return {current,changed,row};
        };
        let {current,changed,row}=compose();
        const published=await win.PlanWorkspace.publication(row);
        const body=node('div','plan-share');
        const heading=node('h3','',row.content.title);heading.id=`plan-share-members-${Date.now()}`;
        body.append(heading,memberList(row,{scrollable:true,labelledBy:heading.id}));
        body.append(node('p','sheet-note',changed?t('shareUpdated',{count:changed}):t('shareFixed')));
        // A published plan shows its link and the ways to share it (ShareDialog.render: Copy link,
        // Post on X, the device's Share…); an unpublished one is published first, which copies it.
        const showLink=async(link)=>body.append(win.ShareDialog.render({kind:'plan',title:row.content.title,link,copied:await win.DesignSync.copyLink(link)}));
        if(published){const dialog=openDialog(t('sharePlan'),body);await showLink(published.link);return dialog;}
        const status=node('p','plan-dialog__status');status.setAttribute('role','status');
        const publish=button(t('publishAndCopy'),async()=>{
            status.textContent=t('publishing');
            try {
                // Device-only models in this device's unpublished members are uploaded or kept now,
                // when the person publishes, not when the box opens: an upload changes the member and
                // so the plan revision (DesignSync.settleDeviceModels). Cancel publishes nothing. A guest
                // names themselves first, so no model goes public for a plan that is then refused.
                const blocked=win.guestPolicyBlocks('publish');if(blocked)throw new Error(blocked);
                const unpublished=current.filter(member=>member.proposalId&&win.proposalStorage.getProposal(member.proposalId)&&!win.DesignSync.publishedCid(member));
                if(await win.DesignSync.settleDeviceModels(unpublished))({current,row}=compose());
                const result=await win.PlanWorkspace.publish(row);
                status.remove();publish.remove();await showLink(result.link);
            }catch(error){status.textContent=error.message;}
        },true);
        body.append(status,publish);return openDialog(t('sharePlan'),body);
    }
    // The construction windows of a plan's members on one month axis. Each bar opens its row.
    function scheduleStrip(content, { titles = new Map(), onPick = null } = {}) {
        const bars=win.BuildoutSchedule.bars(content.schedule||{},content.designCids);
        const span=win.BuildoutSchedule.range(content.schedule);
        const strip=node('div','plan-schedule__gantt');
        if(!span){strip.append(node('p','sheet-note',t('scheduleEmpty')));return strip;}
        const axis=node('div','plan-schedule__axis');
        axis.append(node('span','',span.start),node('span','',span.end));
        const lanes=node('div','plan-schedule__lanes');
        for(const bar of bars){
            const title=titles.get(bar.cid)||t('untitledDesign');
            const accessibleTitle=recordLabel(title, bar.cid, content.designCids);
            const item=node(onPick?'button':'span','plan-schedule__bar');
            if(onPick){item.type='button';item.addEventListener('click',()=>onPick(bar.cid));}
            // Data-dependent geometry only: where on the axis the window sits.
            item.style.setProperty('--plan-schedule-offset',String(bar.offset));
            item.style.setProperty('--plan-schedule-width',String(bar.width));
            item.title=`${accessibleTitle}: ${bar.start} – ${bar.end}`;
            item.setAttribute('aria-label',item.title);
            lanes.append(item);
        }
        strip.append(lanes,axis);
        // Members without dates count as built at every month; they are named, not drawn on the axis.
        const undated=content.designCids.filter(cid=>!content.schedule?.[cid]);
        if(undated.length){
            const row=node('div','plan-schedule__undated');
            row.append(node('span','plan-schedule__undated-label',t('scheduleUndated')));
            for(const cid of undated){
                const item=node(onPick?'button':'span','plan-schedule__undated-item');
                appendRecordLabel(item, titles.get(cid), cid, content.designCids);
                if(onPick){item.type='button';item.addEventListener('click',()=>onPick(cid));}
                row.append(item);
            }
            strip.append(row);
        }
        return strip;
    }
    // Construction windows of the plan's members (docs/buildout-timeline.md). Saving makes a new
    // immutable plan revision, as any plan edit does; the time control then shows it.
    async function schedule(plan, { focus = null, members = [] } = {}) {
        const row=await win.PlanWorkspace.resolve(plan,members);closeContexts();
        const R=win.PlanRecord;
        const titles=new Map(row.designs.map(member=>[member.cid,member.content.title||t('untitledDesign')]));
        const windows=new Map(Object.entries(row.content.schedule||{}).map(([cid,window])=>[cid,{...window}]));
        const body=node('form','plan-schedule');
        body.append(node('p','sheet-note',t('scheduleHint')));
        const stripHost=node('div','plan-schedule__strip');body.append(stripHost);
        const list=node('ul','plan-schedule__rows');body.append(list);
        const status=node('p','plan-dialog__status');status.setAttribute('role','status');body.append(status);
        const footer=node('div','cb-actions plan-dialog__footer');
        let dialog;
        const current=()=>Object.fromEntries([...windows].filter(([,window])=>window.start||window.end));
        const save=button(t('saveSchedule'),async()=>{
            const next=win.PlanComposition.withSchedule(row,current());
            if (!win.SharedPlanSession?.saveLocalRevision(row,next)) win.PlanWorkspace.save(next);
            dialog.close();
            const month=win.BuildoutClock?.month();
            await win.ClickStack.showPlan(next,{designs:win.PlanComposition.localRecords(next,{apiBase:win.DesignSync.apiBase()}),draft:true});
            if(month)win.BuildoutClock.open(month);
            win.showEphemeralMessage?.(t('scheduleSaved'),5000,'success');
        },true);
        // Members without dates can be given a seeded, repeatable scenario on the map; it is never saved.
        const simulate=button(t('simulate'),async()=>{
            dialog.close();
            if(!await win.BuildoutClock.simulate(row))win.showEphemeralMessage?.(t('simulateNothing'),5000,'info');
        });
        simulate.classList.add('plan-schedule__simulate');
        const cancel=button(t('cancel'),()=>dialog.close());footer.append(simulate,cancel,save);body.append(footer);
        const inputs=new Map();
        const update=()=>{
            const draft=current();
            const error=Object.keys(draft).length?R.semanticRules.scheduleError(draft,row.content.designCids):null;
            status.textContent=error?t('scheduleInvalid',{first:R.MONTHS.first,last:R.MONTHS.last}):'';
            const same=JSON.stringify(draft)===JSON.stringify(row.content.schedule||{});
            save.disabled=!!error||same;
            for(const [cid,[start,end]] of inputs){
                const window=windows.get(cid)||{};
                const bad=(window.start||window.end)&&!R.semanticRules.constructionWindow(window);
                start.setAttribute('aria-invalid',String(!!bad));end.setAttribute('aria-invalid',String(!!bad));
            }
            stripHost.replaceChildren(scheduleStrip({designCids:row.content.designCids,schedule:error?{}:draft},{titles,onPick:cid=>inputs.get(cid)?.[0].focus()}));
        };
        const monthInput=(cid,key,label)=>{
            const input=node('input','plan-schedule__month');input.type='month';input.min=R.MONTHS.first;input.max=R.MONTHS.last;
            input.placeholder='YYYY-MM';input.pattern='\\d{4}-\\d{2}';input.value=windows.get(cid)?.[key]||'';input.setAttribute('aria-label',`${recordLabel(titles.get(cid), cid, row.content.designCids)}: ${label}`);
            input.addEventListener('input',()=>{
                const window={...(windows.get(cid)||{}),[key]:input.value};
                // A start alone gives a one-month window until its end is chosen.
                if(key==='start'&&input.value&&!window.end){window.end=input.value;inputs.get(cid)[1].value=input.value;}
                windows.set(cid,window);update();
            });
            return input;
        };
        for(const cid of row.content.designCids){
            const item=node('li','plan-schedule__row');
            const name=node('span','plan-schedule__name');appendRecordLabel(name, titles.get(cid), cid, row.content.designCids);
            const fields=node('div','plan-schedule__fields');
            const start=monthInput(cid,'start',t('scheduleStart')),end=monthInput(cid,'end',t('scheduleEnd'));
            inputs.set(cid,[start,end]);
            const clear=node('button','btn btn-icon plan-schedule__clear');clear.type='button';
            clear.title=t('scheduleClear');clear.setAttribute('aria-label',`${recordLabel(titles.get(cid), cid, row.content.designCids)}: ${t('scheduleClear')}`);
            const icon=node('i','fas fa-xmark');icon.setAttribute('aria-hidden','true');clear.append(icon);
            clear.addEventListener('click',()=>{windows.delete(cid);start.value='';end.value='';update();});
            const startLabel=node('label','plan-schedule__field',t('scheduleStart'));startLabel.append(start);
            const endLabel=node('label','plan-schedule__field',t('scheduleEnd'));endLabel.append(end);
            fields.append(startLabel,endLabel,clear);item.append(name,fields);list.append(item);
        }
        body.addEventListener('submit',event=>{event.preventDefault();if(!save.disabled)save.click();});
        dialog=openDialog(t('scheduleTitle',{title:row.content.title}),body,[],'md');update();
        (inputs.get(focus)?.[0]||inputs.values().next().value?.[0])?.focus();
        return dialog;
    }
    async function syncSharedPlanOnMap(next, previous, { lastChange = null, present = true, notice = 'sharedPlan.updated' } = {}) {
        const previousIds = new Map((previous.designs || []).map((member, index) => [member.cid, previous.memberIds?.[index]]));
        const nextCids = new Set(next.designs.map(member => member.cid));
        const retained = new Map([...previousIds].filter(([cid, id]) => nextCids.has(cid) && id != null));
        const changed = next.designs.filter(member => !retained.has(member.cid));
        const changedBeforeIds = [...previousIds].filter(([cid, id]) => !nextCids.has(cid) && id != null).map(([, id]) => String(id));
        const motion = win.SharedPlanMotion?.prepare?.({ previous, next, change: lastChange, changedBeforeIds });
        try {
        const draftRows = new Map();
        for (const member of changed) {
            const declared = next.designSources?.[member.cid];
            const sourceId = (typeof declared === 'string' ? declared : declared?.sourceId) || win.DesignSync.parcelSourceIdOf(member.content.city);
            const parcelSourceId = sourceId === 'hr-cadastre' ? 'oss-wfs' : sourceId;
            const response = await win.fetch(`${win.DesignSync.apiBase()}/designs/binding`, { method: 'POST', headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ site: win.__siteBinding.siteOf(member.content, { turf: win.turf }), city: member.content.city, toleranceM: member.content.toleranceM, parcelSourceId }) });
            const binding = await response.json();
            if (!response.ok) throw new Error(binding.error || binding.code || 'The shared plan ground is unavailable.');
            draftRows.set(member.cid, { cid: member.cid, content: member.content, city: member.content.city, parcelSourceId, binding: binding.binding });
        }
        let opened = { localIds: new Map(), failed: [], blocked: false };
        if (changed.length || changedBeforeIds.length) {
            opened = await win.handleSharedDesignRoute(changed.map(member => member.cid), { draftRows, enter3D: false, openDetails: false, summary: false, frame: false,
                replaceAppliedIds: changedBeforeIds, retainedProposalIds: [...retained.values()].map(String), sharedPlanSessionRemote: true });
        }
        if (opened.failed.length || opened.blocked) throw new Error('The accepted shared revision could not be shown on this map.');
        next.memberIds = next.content.designCids.map(cid => retained.get(cid) || opened.localIds.get(cid) || `shared-plan-${cid}`);
        if (present) {
            win.PlanWorkspace.save(next);
            await win.ClickStack.showPlan(next, { designs: win.PlanComposition.localRecords(next, { apiBase: win.DesignSync.apiBase() }), draft: true, frame: false });
        }
        await motion?.finish?.({ next, memberIds: next.memberIds });
        if (notice) win.showEphemeralMessage?.(win.i18n.t(notice), 5000, 'success');
        } catch (error) { motion?.cancel?.(); throw error; }
    }
    async function details(plan, { collaborationOnly = false } = {}) {
        const row=await win.PlanWorkspace.resolve(plan);const body=node('div','plan-details');
        const heading=node('h3','',row.content.title), members=memberList(row);
        body.append(heading);
        if (!collaborationOnly) body.append(members);
        let dialog,sharedSession;
        const current=()=>sharedSession?.row||row;
        const actions=node('div','cb-actions');
        actions.append(button(t('sharePlan'),async()=>{const latest=current();dialog.close();await share(latest);},true));
        actions.append(button(t('editPlan'),async()=>{const latest=current();dialog.close();await create({base:latest});}));
        actions.append(button(t('schedule'),async()=>{const latest=current();dialog.close();await schedule(latest);}));
        async function startAgreement(investors = false) {
            await win.ensureOptionalTool('agreementEditor');
            if (!body.isConnected) return;
            const latest = current();
            dialog.close();
            if (investors) return win.AgreementDialog.open({ plan: latest, electorate: 'investors' });
            return win.AgreementDialog.open({plan:latest});
        }
        actions.append(button(t('createAgreement'), () => startAgreement()));
        const crowdfunding = button(win.i18n.t('agreement.funding.title'), () => startAgreement(true));
        crowdfunding.dataset.planAction = 'create-crowdfunding';
        actions.append(crowdfunding);
        if (!collaborationOnly) body.append(actions,win.PlanFileUI.planControls(row, { getRow: current }));
        const collaboration=node('div','plan-details__collaboration');
        body.append(collaboration);
        sharedSession=win.SharedPlanSession?.mount({ row, host: collaboration, onChange:latest=>{
            heading.textContent=latest.content.title;
            members.replaceChildren(...memberList(latest).childNodes);
        } });
        dialog=openDialog(collaborationOnly ? win.i18n.t('sharedPlan.collaborate') : t('plan'),body);
        if (collaborationOnly) body.classList.add('plan-collaboration');
        dialog.closed.then(()=>sharedSession?.dispose?.());
        await sharedSession?.ready;
        return dialog;
    }
    win.PlanDialog=Object.freeze({create,addDesign,share,details,collaborate: plan => details(plan, { collaborationOnly: true }),schedule,scheduleStrip,syncSharedPlanOnMap});
})(window);

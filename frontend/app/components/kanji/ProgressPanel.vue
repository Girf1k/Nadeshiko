<script setup lang="ts">
import {mdiPaletteOutline,mdiSync,mdiChevronDown,mdiDownloadOutline,mdiPlay,mdiPause,mdiInformationOutline,mdiMagnify} from '@mdi/js';
import type {Media} from '@brigadasos/nadeshiko-sdk';
import {levels,type GridResponse,type KanjiLevel} from '@brigadasos/nadeshiko-shared/kanjiGrid';
import {colors,decode,groupsFor,modes,type Mode,type KanjiGroup} from '~/utils/kanjiGrid';
import KanjiDetail from '~/components/studio/KanjiDetail.vue';
import {ankiStore} from '~/stores/anki';

import {collectReviews,withReplay} from '~/utils/kanjiReview';
import {encode} from '~/utils/cardHealthSync';
import type {Format} from '~/utils/kanjiExport';
import type {KanjiIndexGrouping} from '~/utils/routes';
import {useToastSuccess,useToastError} from '~/utils/toast';
const formats:Format[]=['png','pdf','json','webm'];
const videoSupported=typeof MediaRecorder!=='undefined'&&MediaRecorder.isTypeSupported('video/webm');
const props = defineProps<{
  selection?: KanjiGroup;
  grouping?: KanjiIndexGrouping;
}>();

const {t,locale}=useI18n();
const localePath=useLocalePath();
const {formatNumber}=useFormat();
const account=userStore();
const anki=ankiStore();
const sdk=useNadeshikoSdk();
const {mediaName}=useMediaName();
const mode=ref<Mode>(props.grouping ?? 'jlpt');
const filter=ref<KanjiLevel>();
const query=ref('');
const selected=ref('');
const response=shallowRef<GridResponse>();
const dayIndex=ref(0);
const openGroups=ref(new Set<string>());
const playing=ref(false);
const loading=ref(true);
const failed=ref(false);
const titles=shallowRef<Media[]>([]);
const mediaQuery=ref('');
const media=shallowRef<Media>();
const characters=ref('');
const mediaBusy=ref(false);
const mediaError=ref(false);
const source=ref('');
const deck=ref('');
const dialog=ref<'sync'|'appearance'|'export'>();
const defaults=()=>({size:40,colors:{...colors}});
const style=ref(defaults());
const draft=ref(defaults());
const work=ref<number>();
let task:AbortController|undefined;
const filenames={rtk:'remembering_the_kanji',klc:'the_kodansha_kanji_learners_course_klc',jpdb:'jpdbv2_kanji_frequency_list'};
const lists=shallowRef<Partial<Record<Mode,KanjiGroup[]>>>({});
const listFailed=ref(false);
const listPending=ref(false);
const sourceLabels=computed<Record<string,string>>(()=>({anki:'Anki',jpdb:'JPDB',wanikani:'WaniKani',jiten:'Jiten',frequency:t('vocabulary.sources.frequency'),manual:t('vocabulary.sources.manual'),word_set:t('vocabulary.wordSets.title'),text:t('vocabulary.sources.text')}));
async function loadLists(){
 listFailed.value=false;listPending.value=false;
 const which=mode.value;
 if(!(which in filenames)||lists.value[which])return;
 listPending.value=true;
 try{
   const data=await $fetch<{groups:{name:string;characters:string}[]}>('/data/kanji-groups/'+filenames[which as keyof typeof filenames]+'.json');
   const seen=new Set<string>();
   const rows=data.groups.map(g=>{
     const glyphs=Array.from(g.characters).filter(c=>{
       if(seen.has(c)||!c.trim())return false;
       seen.add(c);return true;
     });
     return {label:g.name,glyphs};
   }).filter(g=>g.glyphs.length);
   lists.value={...lists.value,[which]:rows};
 }catch{if(mode.value===which)listFailed.value=true;}
 finally{if(mode.value===which)listPending.value=false;}
}
function cancel(){
 task?.abort();task=undefined;work.value=undefined;dialog.value=undefined;
}
async function run(kind:'sync'|'appearance'|'export',format:Format='png'){
 if(work.value!=null)return;
 const controller=new AbortController();
 task=controller;
 const signal=controller.signal;
 const profile=anki.activeProfile?.id??'';
 const payload={profile,account:String(account.userId)};
 work.value=0;
 const update=(p:number)=>{if(!signal.aborted)work.value=p;};
 try{
   if(kind==='export'){
     if(!current.value)return;
     const {exportKanji}=await import('~/utils/kanjiExport');
     signal.throwIfAborted();
     await exportKanji(format,visible.value,current.value,days.value,style.value.colors,legend.value,signal,update);
   }else if(kind==='appearance'){
     await $fetch('/v1/user/vocabulary/kanji',{method:'POST',body:{...payload,kind,value:draft.value},signal,retry:0});
     if(!signal.aborted)style.value=draft.value;
   }else{
     const notes=response.value?.notes??[];
     const token=response.value?.token;
     const archive=await collectReviews(notes,(action,params)=>{
       signal.throwIfAborted();
       return anki.executeAction(action,params,{silent:true,signal});
     },n=>update(Math.floor(n/notes.length*95)));
     const packed=await encode(archive);
     signal.throwIfAborted();
     await $fetch('/v1/user/vocabulary/kanji',{method:'POST',body:{...payload,token,kind:'anki',...packed},signal,retry:0});
     if(!signal.aborted)await load();
   }
   if(!signal.aborted){
     if(kind!=='export')useToastSuccess(t('myKanji.saved'));
     dialog.value=undefined;
   }
 }catch{
   if(!signal.aborted)useToastError(t(kind==='sync'?'myKanji.syncError':'myKanji.failed'));
 }finally{if(task===controller){work.value=undefined;task=undefined;}}
}
function open(kind:'sync'|'appearance'|'export'){
 pause();
 draft.value={size:style.value.size,colors:{...style.value.colors}};
 dialog.value=kind;
}

const days=computed(()=>withReplay(response.value));
const current=computed(()=>days.value[dayIndex.value]);
const states=computed(()=>decode(current.value?.grid));
const dateLabel=computed(()=>current.value?new Date(current.value.day).toLocaleDateString(locale.value,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}):'');
const legend=computed(()=>Object.fromEntries(levels.map(k=>[k,t(`myKanji.${k}`)])) as Record<KanjiLevel,string>);
const options=computed(()=>({jlpt:'JLPT',joyo:'Jōyō',grade:t('kanjiIndex.byGrade'),frequency:t('myKanji.frequency'),wk:'WaniKani',rtk:'RTK',klc:'KLC',jpdb:'JPDB',kanken:t('kanjiIndex.byKanken'),strokes:t('kanjiIndex.byStrokes'),media:t('myKanji.media')}));
const extraKanji=computed(()=>{
 const index=response.value?.index??[];
 const known=new Set(index.filter(row=>row.jlpt!=null||row.rank!=null||(row.grade!=null&&row.grade<=8)).map(k=>k.character));
 const extra=new Set<string>();
 for(const day of response.value?.days??[])for(const glyphs of Object.values(day.grid))for(const glyph of glyphs)if(!known.has(glyph))extra.add(glyph);
 for(const word of response.value?.replay??[])for(const glyph of word.text.match(/\p{Unified_Ideograph}/gu)??[])if(!known.has(glyph))extra.add(glyph);
 return [...extra];
});
const groups=computed(()=>{
 if(props.selection)return [props.selection];
 if(mode.value in filenames)return lists.value[mode.value]??[];
 const index=response.value?.index??[];
 const extra=mode.value==='jlpt'?extraKanji.value:[];
 const result=groupsFor(mode.value,index,extra,characters.value,media.value?mediaName(media.value):'',grade=>grade===8?t('kanjiIndex.secondary'):t('tokenTooltip.kanjiGrade',{grade}),t('kanjiIndex.noJlpt'));
 return mode.value==='strokes'?result.map(group=>({...group,label:t('kanjiIndex.strokeGroup',{count:Number(group.label)})})):result;
});
const level=(c:string)=>states.value.get(c)??'unseen';
const counts=computed(()=>{
 const result={familiar:0,learning:0,weak:0,struggling:0,unseen:0};
 for(const group of groups.value)for(const glyph of group.glyphs)result[level(glyph)]++;
 return result;
});
const visible=computed(()=>groups.value.map(group=>{
 const full=group.glyphs;
 const glyphs=full.filter(c=>(!filter.value||level(c)===filter.value)&&(props.selection||!query.value||query.value.includes(c)));
 return {label:group.label,glyphs,total:full.length,familiar:full.filter(c=>level(c)==='familiar').length};
}).filter(group=>group.glyphs.length));
// The public index owns the tiles. Only compute annotations for the selected group or search.
const annotations = computed(() => {
 if (!props.selection || !response.value) return;
 return new Map((visible.value[0]?.glyphs ?? []).map(glyph => {
   const state = level(glyph);
   return [glyph, { state, color: style.value.colors[state], label: legend.value[state] }] as const;
 }));
});
const summary = computed(() => {
 const first = visible.value[0];
 if (!props.selection || !first) return;
 return { total: first.total, familiar: first.familiar, color: style.value.colors.familiar };
});
function inspect(glyph: string) {
 pause();
 selected.value = glyph;
}
const tileSize = computed(() => style.value.size);
defineExpose({ annotations, inspect, tileSize, summary });
watch(() => props.grouping, (value) => {
 if (value && props.selection) mode.value = value;
});
watch(() => props.selection, (selection, previous) => {
 selected.value = '';
 if (!!selection !== !!previous) {
   filter.value = undefined;
   pause();
 }
});
const expanded=(key:string)=>!!query.value||!!filter.value||openGroups.value.has(key);
function toggle(key:string){
 if(query.value||filter.value)return;
 if(openGroups.value.has(key))openGroups.value.delete(key);
 else openGroups.value.add(key);
}
watch(groups,list=>{openGroups.value=new Set(list.slice(0,mode.value==='jlpt'?3:1).map(group=>group.label));});
let request:AbortController|undefined;
let timer:ReturnType<typeof setInterval>|undefined;
let debounce:ReturnType<typeof setTimeout>|undefined;
let mediaGeneration=0;
function pause(){clearInterval(timer);playing.value=false;}
function play(){
 if(playing.value)return pause();
 if(dayIndex.value===days.value.length-1)dayIndex.value=0;
 playing.value=true;
 timer=setInterval(()=>{
   dayIndex.value++;
   if(dayIndex.value>=days.value.length-1)pause();
 },Math.max(120,Math.min(900,18000/days.value.length)));
}
async function load(){
 pause();selected.value='';response.value=undefined;
 request?.abort();
 const controller=new AbortController();
 request=controller;
 loading.value=true;failed.value=false;
 try{
   const result=await $fetch<GridResponse>('/v1/user/vocabulary/kanji',{query:{profile:anki.activeProfile?.id??'',source:source.value,deck:deck.value},signal:controller.signal,retry:0,timeout:30000});
   if(controller.signal.aborted)return;
   response.value=result;
   style.value=result.appearance??defaults();
   dayIndex.value=days.value.length-1;
 }catch{if(!controller.signal.aborted)failed.value=true;}
 finally{if(!controller.signal.aborted)loading.value=false;}
}
async function findTitles(){
 const generation=++mediaGeneration;
 mediaBusy.value=true;mediaError.value=false;
 try{
   const result=await sdk.listMedia({query:mediaQuery.value.trim()||undefined,take:30});
   if(generation===mediaGeneration)titles.value=result.media;
 }catch{if(generation===mediaGeneration)mediaError.value=true;}
 finally{if(generation===mediaGeneration)mediaBusy.value=false;}
}
async function choose(title:Media){
 const generation=++mediaGeneration;
 media.value=title;characters.value='';mediaBusy.value=true;mediaError.value=false;
 try{
   const data=await $fetch<{characters:string}>('/v1/user/vocabulary/kanji',{query:{media:title.publicId}});
   if(generation===mediaGeneration)characters.value=data.characters;
 }catch{if(generation===mediaGeneration)mediaError.value=true;}
 finally{if(generation===mediaGeneration)mediaBusy.value=false;}
}
watch(mediaQuery,()=>{
 clearTimeout(debounce);mediaGeneration++;titles.value=[];
 if(mode.value==='media'&&!media.value)debounce=setTimeout(findTitles,300);
});
watch(mode,value=>{
 void loadLists();
 filter.value=undefined;query.value='';pause();clearTimeout(debounce);
 if(value==='media'&&!media.value)void findTitles();
});
watch([source,deck],load);
watch([()=>account.userId,()=>anki.activeProfile?.id],()=>{cancel();if(source.value||deck.value){source.value='';deck.value='';}else void load();});
onMounted(load);
onBeforeUnmount(()=>{cancel();pause();request?.abort();mediaGeneration++;clearTimeout(debounce);});
</script>

<template>
  <div class="kanji-page">
    <header class="mb-5 flex min-h-[2.375rem] flex-wrap items-center justify-between gap-3">
      <slot name="selection" />
      <div class="flex flex-wrap items-center gap-2">
        <slot name="layout" />
        <select v-if="anki.profiles.length>1" class="nd-select max-w-40" :value="anki.activeProfile?.id" :aria-label="t('accountSettings.anki.profile')" @change="anki.setActiveProfileId(($event.target as HTMLSelectElement).value)">
          <option v-for="profile in anki.profiles" :key="profile.id" :value="profile.id">{{profile.name}}</option>
        </select>
        <button type="button" class="nd-btn" :disabled="!response" @click="open('sync')"><UiBaseIcon :path="mdiSync" size="17"/>Anki</button>
        <button type="button" class="nd-btn" :disabled="!response" :title="t('myKanji.appearance')" :aria-label="t('myKanji.appearance')" @click="open('appearance')"><UiBaseIcon :path="mdiPaletteOutline" size="18"/></button>
        <button type="button" class="nd-btn" :disabled="!current||!visible.length" :title="t('myKanji.export')" :aria-label="t('myKanji.export')" @click="open('export')"><UiBaseIcon :path="mdiDownloadOutline" size="18"/><span class="hidden lg:inline">{{t('myKanji.export')}}</span></button>
      </div>
    </header>
    <div class="filters flex flex-wrap items-center gap-2">
      <slot name="filters" />
      <select v-if="!selection" v-model="mode" class="nd-select" :aria-label="t('kanjiIndex.groupBy')">
        <option v-for="kind in modes" :key="kind" :value="kind">{{options[kind]}}</option>
      </select>
      <select v-if="response?.sources?.length" :value="source" class="nd-select" :aria-label="t('vocabulary.browse.allSources')" @change="deck='';source=($event.target as HTMLSelectElement).value">
        <option value="">{{t('vocabulary.browse.allSources')}}</option>
        <option v-for="item in response.sources" :key="item" :value="item">{{sourceLabels[item]??item}}</option>
      </select>
      <select v-if="response?.decks?.length && (!source||source==='anki')" :value="deck" class="nd-select" :aria-label="t('mining.leeches.allDecks')" @change="deck=($event.target as HTMLSelectElement).value;if(deck)source='anki'">
        <option value="">{{t('mining.leeches.allDecks')}}</option>
        <option v-for="item in response.decks" :key="item" :value="item">{{item}}</option>
      </select>
      <label v-if="!selection" for="studio-kanji-search" class="flex min-w-36 flex-1 items-center gap-2 rounded-full border border-line-subtle bg-surface px-4 py-2">
        <span class="sr-only">{{t('myKanji.find')}}</span>
        <UiBaseIcon :path="mdiMagnify" size="18"/>
        <input id="studio-kanji-search" v-model.trim="query" type="search" class="min-w-0 flex-1 bg-transparent text-sm" :aria-label="t('myKanji.find')" :placeholder="t('common.search')"/>
      </label>
      <slot name="search" />
    </div>
    <slot name="levels" />
    <p v-if="loading||(!selection&&listPending)" class="mt-8 text-ink-muted">{{t('common.loading')}}</p>
    <button type="button" v-else-if="failed||(!selection&&listFailed)" class="nd-btn mt-6" @click="!selection&&listFailed?loadLists():load()">{{t('searchErrors.retry')}}</button>
    <template v-else>
      <div v-if="!selection&&mode==='media'" class="mt-5">
        <div v-if="media" class="flex items-center gap-3">
          <div class="relative h-14 w-10 shrink-0 overflow-hidden rounded"><MediaCover :media="media" :alt="mediaName(media)"/></div>
          <strong class="truncate">{{mediaName(media)}}</strong>
          <button type="button" class="nd-btn ms-auto" @click="media=undefined;characters='';findTitles()">{{t('myKanji.change')}}</button>
        </div>
        <template v-else>
          <input v-model="mediaQuery" type="search" class="nd-input w-full" :aria-label="t('common.search')" :placeholder="t('common.search')"/>
          <div class="mt-3 grid max-h-72 gap-1 overflow-auto sm:grid-cols-2 lg:grid-cols-3">
            <button type="button" v-for="item in titles" :key="item.publicId" class="flex min-w-0 items-center gap-3 rounded-lg p-2 text-start hover:bg-surface-lift" @click="choose(item)">
              <span class="relative h-14 w-10 shrink-0 overflow-hidden rounded"><MediaCover :media="item" :alt="mediaName(item)"/></span><span class="truncate text-sm">{{mediaName(item)}}</span>
            </button>
          </div>
          <p v-if="!titles.length&&!mediaBusy&&!mediaError" class="text-ink-muted">{{t('myKanji.empty')}}</p>
        </template>
        <p v-if="mediaBusy" class="mt-4 text-ink-muted">{{t('common.loading')}}</p>
        <button type="button" v-if="mediaError" class="nd-btn mt-4" @click="media?choose(media):findTitles()">{{t('searchErrors.retry')}}</button>
      </div>
      <template v-if="selection||mode!=='media'||(media&&!mediaBusy&&!mediaError)">
        <div class="my-5 flex flex-wrap items-center gap-2">
          <button type="button" v-for="key in levels" :key="key" class="pill" :style="{'--tone':style.colors[key]}" :aria-pressed="filter===key" @click="filter=filter===key?undefined:key">
            <i class="size-2 rounded-full" :style="{background:style.colors[key]}"/>{{legend[key]}}<b>{{formatNumber(counts[key])}}</b>
          </button>
          <details class="basis-full sm:basis-auto">
            <summary class="flex cursor-pointer list-none items-center gap-1 p-1 text-xs text-ink-muted"><UiBaseIcon :path="mdiInformationOutline" size="17"/>{{t('myKanji.estimate')}}</summary>
            <p class="mt-1 max-w-prose rounded-xl border border-subtle bg-surface p-4 text-sm shadow-xl">{{t('myKanji.hint')}}</p>
          </details>
        </div>
        <div v-if="days.length>1" class="mb-5 flex flex-wrap items-center gap-2">
          <button type="button" class="nd-btn !size-9 !p-0" :aria-label="playing?t('myKanji.pause'):t('myKanji.play')" @click="play"><UiBaseIcon :path="playing?mdiPause:mdiPlay" size="18"/></button>
          <input v-model.number="dayIndex" type="range" min="0" :max="days.length-1" class="min-w-12 flex-1 accent-emerald-500" :aria-label="t('myKanji.play')" :aria-valuetext="dateLabel" @input="pause"/>
          <span v-if="current?.reconstructed" class="text-xs text-ink-muted">{{t('myKanji.replay')}}</span>
          <time class="text-sm tabular-nums">{{dateLabel}}</time>
        </div>
        <UiCallout v-if="!states.size" variant="tip" class="mb-4">
          <p class="max-w-prose">{{ t('myKanji.hint') }}</p>
          <template #actions>
            <NuxtLink class="nd-btn-accent shrink-0" :to="localePath('/studio/vocabulary')">{{t('mediaBrowse.coverageHookCta')}}</NuxtLink>
          </template>
        </UiCallout>
        <p v-if="!visible.length&&(!selection||selection.glyphs.length)" class="py-5 text-sm text-ink-muted">{{t('myKanji.empty')}}</p>
        <section v-for="group in selection ? [] : visible" :key="group.label" class="group-box">
          <button type="button" class="flex w-full items-center gap-3 p-4 text-start" :aria-expanded="expanded(group.label)" :disabled="!!(query||filter)" @click="toggle(group.label)">
            <b class="truncate">{{group.label}}</b>
            <span class="ms-auto h-1.5 w-1/4 shrink-0 overflow-hidden rounded-full bg-surface-lift"><span class="block h-full rounded-full" :style="{background:style.colors.familiar,width:100*group.familiar/group.total+'%'}"/></span>
            <span class="shrink-0 text-sm tabular-nums" :title="legend.familiar">{{group.familiar}} / {{group.total}}</span>
            <span class="w-12 text-end text-xs text-ink-muted">{{Math.round(100*group.familiar/group.total)}}%</span>
            <UiBaseIcon v-if="!query&&!filter" :path="mdiChevronDown" size="18" :class="{'rotate-180':expanded(group.label)}"/>
          </button>
          <div v-if="expanded(group.label)" class="tiles" :style="{'--size':style.size+'px'}">
            <button type="button" v-for="glyph in group.glyphs" :key="glyph" :style="{'--tone':style.colors[level(glyph)]}" :data-level="level(glyph)" :aria-label="glyph+' · '+legend[level(glyph)]" :title="legend[level(glyph)]" @click="inspect(glyph)"><span lang="ja">{{glyph}}</span></button>
          </div>
        </section>
      </template>
    </template>
    <CommonBaseModal v-if="dialog" :open="true" :label="t('myKanji.'+dialog)" panel-class="w-[28rem] max-w-[94vw] max-h-[90dvh] overflow-auto rounded-2xl bg-surface p-6" @close="cancel">
      <h2 class="mb-4 text-lg font-semibold">{{t('myKanji.'+dialog)}}</h2>
      <template v-if="dialog==='appearance'">
        <label class="mb-4 flex items-center justify-between gap-3">{{t('myKanji.size')}} <input type="range" v-model.number="draft.size" min="32" max="72" step="2"/>{{draft.size}}</label>
        <label v-for="key in levels" :key="key" class="flex items-center gap-3 py-1.5 text-sm">
          <span class="grid size-9 place-items-center rounded-lg text-xl" lang="ja" :style="{background:'color-mix(in srgb,'+draft.colors[key]+' 23%,transparent)'}">字</span>
          {{legend[key]}}<input v-model="draft.colors[key]" type="color" class="ms-auto h-8 w-10 cursor-pointer"/>
        </label>
      </template>
      <template v-if="dialog==='sync'">
        <p class="text-sm text-ink-muted">{{t('myKanji.consent')}}</p>
        <NuxtLink v-if="!response?.notes?.length || !anki.activeProfile" class="nd-btn mt-4" :to="localePath('/studio/vocabulary')">{{t('mediaBrowse.coverageHookCta')}}</NuxtLink>
        <p v-if="response?.synced" class="mt-4 text-sm">{{t('connections.tracker.lastSynced',{date:new Date(response.synced).toLocaleString(locale)})}} · {{response.fsrs?'FSRS':t('myKanji.interval')}}</p>
      </template>
      <div v-if="dialog==='export'" class="grid grid-cols-2 gap-2">
        <button type="button" v-for="type in formats" :key="type" class="nd-btn" :disabled="work!=null || (type==='webm' && (days.length<2||!videoSupported))" @click="run('export',type)">{{type==='webm'?'WebM':type.toUpperCase()}}</button>
        <small v-if="days.length<2||!videoSupported" class="col-span-2 text-ink-muted">{{t('myKanji.videoHint')}}</small>
      </div>
      <progress v-if="work!=null" class="mt-4 w-full" :value="work" max="100"/>
      <footer class="mt-6 flex flex-wrap justify-end gap-2">
        <button type="button" v-if="dialog==='appearance'" class="nd-btn me-auto" @click="draft=defaults()">{{t('myKanji.restore')}}</button>
        <button type="button" class="nd-btn" @click="cancel">{{t('common.cancel')}}</button>
        <button type="button" v-if="dialog==='appearance'||(dialog==='sync' && response?.notes?.length && anki.activeProfile)" class="nd-btn" :disabled="work!=null" @click="run(dialog)">{{dialog==='sync'?t('myKanji.sync'):t('accountSettings.anki.modal.save')}}</button>
      </footer>
    </CommonBaseModal>
    <KanjiDetail :profile="anki.activeProfile?.id??''" :deck="deck" :source="source" :palette="style.colors" v-if="selected" :key="selected" :glyph="selected" :level="level(selected)" :media="!selection&&mode==='media'?media?.publicId:undefined" @close="selected=''"/>
  </div>
</template>
<style scoped>
.group-box{border:1px solid var(--line);border-radius:1rem;background:var(--surface);margin-bottom:.85rem}
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(var(--size),1fr));gap:.35rem;padding:0 1rem 1rem}
.tiles button{display:grid;place-items:center;aspect-ratio:1;font-size:calc(var(--size)*.53);background:color-mix(in srgb,var(--tone) 20%,var(--surface));color:color-mix(in srgb,var(--tone) 40%,var(--ink));border-radius:.45rem;border:1px solid color-mix(in srgb,var(--tone) 20%,transparent)}
.tiles button[data-level="unseen"]{color:var(--ink-muted);background:var(--surface-lift);border-color:transparent}
.tiles button:hover,.tiles button:focus-visible,.pill[aria-pressed="true"]{outline:2px solid var(--tone);outline-offset:1px}
.pill{display:inline-flex;align-items:center;gap:.45rem;padding:.4rem .65rem;background:var(--surface);font-size:.8rem;border-radius:.6rem}
.pill b{font-variant-numeric:tabular-nums}
.kanji-page{container-type:inline-size}
.filters select{max-width:min(100%,15rem)}
.kanji-page input[type=range]{accent-color:#10b981}
@container(max-width:48rem){.filters{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}.filters select{width:100%;max-width:none}.filters label{min-width:0}.filters label:nth-child(3){grid-column:span 2}.filters :deep(.kanji-index__by),.filters :deep(.kanji-index__search){grid-column:1/-1}}
@container(max-width:28rem){.pill{font-size:.75rem;gap:.3rem;padding:.33rem .5rem}.tiles{grid-template-columns:repeat(auto-fill,minmax(var(--size),1fr));gap:.25rem;padding:0 .65rem .65rem}}
</style>

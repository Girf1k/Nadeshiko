<script setup lang="ts">
import {mdiClose,mdiArrowRight} from '@mdi/js';
import {buildKanjiPath,buildWordSearchPath} from '~/utils/routes';
import {glossLanguageFor} from '~/utils/wordCard';
import {useKanjiView} from '~/composables/useKanjiView';
import {resolveSearchResponse} from '~/utils/resolvers';
import type {SdkSearchResponse,SearchResponse} from '~/types/search';

import type {KanjiLevel} from '@brigadasos/nadeshiko-shared/kanjiGrid';

const props=defineProps<{glyph:string;profile:string;source:string;deck:string;palette:Record<KanjiLevel,string>;level:KanjiLevel;media?:string}>();
const emit=defineEmits<{close:[]}>();
const {t,locale}=useI18n();
const localePath=useLocalePath();
const {card,show,state,clear}=useKanjiView(()=>glossLanguageFor(locale.value));
const {contentRating}=useContentRating();
type Word={headword:string;reading:string|null;state:string;wordId:number;trouble:boolean;metrics:{interval:number;retention:number|null;stable:boolean|null}[]};
const words=ref<Word[]>([]);
const known=computed(()=>words.value.filter(word=>word.state==='known').length);
const pending=ref(true);
const failed=ref(false);
const practice=ref(false);
const examplesPending=ref(false);
const sentences=shallowRef<SearchResponse>();
const error=ref(false);
const controller=new AbortController();
type ReadingCounts=Record<string,{known:number;learning:number}>;
const evidence=ref<ReadingCounts>({});
function readingState(reading:string){
 const counts=evidence.value[reading];
 if(!counts)return 'unseen';
 if(counts.known>=2)return 'familiar';
 if(counts.known+counts.learning)return 'learning';
 return 'unseen';
}
const readings=(kind:string)=>card.value?.readings.filter(r=>r.kind===kind)??[];
const path=computed(()=>({path:localePath(buildWordSearchPath(props.glyph)),query:{match:'contains'}}));
onMounted(async()=>{
 void show(props.glyph);
 try{
   const result=await $fetch<{words:Word[];readings:ReadingCounts}>('/v1/user/vocabulary/kanji',{query:{character:props.glyph,source:props.source,deck:props.deck,profile:props.profile},signal:controller.signal});
   evidence.value=result.readings;
   words.value=result.words;
 }catch{if(!controller.signal.aborted)failed.value=true;}finally{pending.value=false;}
});
onBeforeUnmount(()=>{controller.abort();clear();});
async function examples(){
 practice.value=true;
 error.value=false;
 if(sentences.value||examplesPending.value)return;
 examplesPending.value=true;
 try{
   const raw=await $fetch<SdkSearchResponse>('/v1/search/comprehension',{method:'POST',signal:controller.signal,retry:0,body:{
     query:{search:props.glyph,matchMode:'CONTAINS'},take:12,include:['media'],
     filters:{contentRating:contentRating.value,...(props.media?{media:{include:[{mediaPublicId:props.media}]}}:{})},
   }});
   const data=resolveSearchResponse(raw);
   const score=(item:SearchResponse['results'][number])=>{
     const info=item.segment.comprehension;
     if(!info)return 1000;
     return info.unknownCount-(info.unknownWords?.some(w=>w.includes(props.glyph))?1:0);
   };
   data.results.sort((a,b)=>score(a)-score(b));
   sentences.value={...data,results:data.results.slice(0,3)};
 }catch{if(!controller.signal.aborted)error.value=true;}finally{examplesPending.value=false;}
}
</script>

<template>
  <CommonBaseModal :open="true" :label="glyph" overlay-class="items-stretch justify-end bg-fixed-scrim/60" panel-class="w-full max-w-2xl overflow-y-auto bg-background p-5 sm:p-7" transition="nd-drawer" @close="emit('close')">
    <div class="mb-5 flex items-start gap-5">
      <span lang="ja" class="grid size-24 shrink-0 place-items-center rounded-2xl text-6xl" :style="{background:'color-mix(in srgb,'+palette[level]+' 20%,transparent)'}">{{glyph}}</span>
      <div class="min-w-0 flex-1">
        <span class="text-xs text-ink-muted">{{t('myKanji.'+level)}}</span>
        <h2 class="mt-1 text-xl font-semibold">{{card?.meanings.slice(0,4).join(', ')}}</h2>
        <p v-if="state==='loading'" class="text-sm text-ink-muted">{{t('common.loading')}}</p>
      </div>
      <button type="button" class="nd-btn !size-9 !p-0" :aria-label="t('common.close')" @click="emit('close')"><UiBaseIcon :path="mdiClose" size="18"/></button>
    </div>
    <div v-if="card && !practice" class="mb-5 space-y-3">
      <div v-for="kind in ['on','kun']" :key="kind">
        <div v-if="readings(kind).length" class="flex flex-wrap items-center gap-2">
          <span class="w-10 text-xs text-ink-muted">{{kind==='on'?t('tokenTooltip.kanjiOn'):t('tokenTooltip.kanjiKun')}}</span>
          <span v-for="r in readings(kind)" :key="r.reading" class="inline-flex items-center gap-2 rounded-lg bg-surface px-3 py-1.5" :title="t('myKanji.'+readingState(r.reading))">
            <i class="size-2 rounded-full" :style="{background:palette[readingState(r.reading)]}"/>
            <span lang="ja">{{r.reading}}</span>
            <small class="text-ink-muted">{{evidence[r.reading]?.known??0}}</small>
          </span>
        </div>
      </div>
      <p class="text-xs text-ink-muted">{{t('myKanji.readingHint')}}</p>
    </div>
    <div class="mb-5 flex flex-wrap gap-2">
      <button type="button" class="nd-btn" :aria-pressed="practice" @click="practice?practice=false:examples()">{{practice?t('accountSettings.tabs.vocabulary'):t('myKanji.practice')}}</button>
      <NuxtLink :to="path" class="nd-btn">{{t('tokenTooltip.kanjiAllSentences',{kanji:glyph})}}</NuxtLink>
      <NuxtLink :to="localePath(buildKanjiPath(glyph))" class="nd-btn">{{t('tokenTooltip.kanjiPage')}}</NuxtLink>
    </div>
    <template v-if="practice">
      <button type="button" v-if="error" class="nd-btn" @click="examples">{{t('searchErrors.retry')}}</button>
      <p v-else-if="!sentences">{{t('common.loading')}}</p>
      <SearchSegmentContainer v-else-if="sentences.results.length" :search-data="sentences" :is-loading="false"/>
      <p v-else>{{t('tokenTooltip.kanjiNoSentences',{kanji:glyph})}}</p>
    </template>
    <template v-else>
      <NuxtLink :to="{path:localePath('/studio/vocabulary'),query:{q:glyph}}" class="my-4 flex items-center justify-between font-semibold hover:underline">{{t('accountSettings.tabs.vocabulary')}}<UiBaseIcon :path="mdiArrowRight" size="18"/></NuxtLink>
      <p v-if="pending">{{t('common.loading')}}</p>
      <p v-else-if="failed">{{t('cardHealth.syncError')}}</p>
      <p v-else-if="!words.length" class="text-sm text-ink-muted">{{t('myKanji.noWords')}}</p>
      <div v-else class="mb-3 flex flex-wrap gap-4 text-xs text-ink-muted">
        <span>{{t('vocabulary.counts.known')}} · {{known}}</span>
        <span>{{t('vocabulary.counts.learning')}} · {{words.length-known}}</span>
      </div>
      <NuxtLink v-for="word in words.slice(0,100)" :key="word.wordId" :to="{path:localePath('/studio/vocabulary'),query:{q:word.headword}}" class="flex min-h-12 items-center gap-3 border-b border-subtle py-2 hover:underline">
        <div class="min-w-0">
          <span lang="ja" class="font-semibold">{{word.headword}}</span> <span lang="ja" class="text-sm text-ink-muted">{{word.reading}}</span>
          <div v-for="(metric,i) in word.metrics" :key="i" class="text-xs text-ink-muted">
            {{t('myKanji.interval')}} {{t('studio.days',{n:metric.interval})}}
            <span v-if="metric.retention!=null"> · {{t('myKanji.retention')}} {{metric.retention}}%</span>
            <span v-if="metric.stable!=null"> · FSRS {{metric.stable?'≥':'<'}} 21 d</span>
          </div>
        </div>
        <small class="ms-auto">{{t('vocabulary.counts.'+word.state)}}</small>
        <i class="size-2 shrink-0 rounded-full" :style="{background:word.trouble?palette.struggling:word.state==='known'?palette.familiar:palette.learning}"/>
      </NuxtLink>
      <NuxtLink v-if="words.length>100" class="nd-btn mt-3" :to="{path:localePath('/studio/vocabulary'),query:{q:glyph}}">{{t('tokenTooltip.kanjiAllWords',{count:words.length})}}</NuxtLink>
    </template>
  </CommonBaseModal>
</template>

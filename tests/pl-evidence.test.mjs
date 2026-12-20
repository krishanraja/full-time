import test from 'node:test';
import assert from 'node:assert/strict';
import { daysForRun,canonicalTeam,fixtureFromFotmob,leagueFixtures,normalize,ledgerItem,matchKey,parseStats,validate,DOMAINS } from '../scripts/pl-evidence/core.mjs';
import { parseRss,exactApprovedUrl,publisherUrl,discoverQuery } from '../scripts/pl-evidence/collect.mjs';
const f={date:'2026-10-18',home:'Arsenal',away:'Chelsea',score:'2-1',provider_id:42};
const rawFixture={id:42,home:{name:'Arsenal',score:2},away:{name:'Chelsea',score:1},status:{utcTime:'2026-10-18T15:00:00Z',finished:true}};
const raw=(ordinal,entry)=>ledgerItem(f,'fotmob.com',ordinal,entry);
test('thirty exact permitted sources, excluding fixture-only premierleague.com',()=>{assert.equal(DOMAINS.length,30);assert.ok(DOMAINS.includes('fotmob.com'));assert.ok(!DOMAINS.includes('premierleague.com'));});
test('London timezone and three fully completed dates',()=>{
  assert.deepEqual(daysForRun(new Date('2026-10-19T06:59:00Z')),['2026-10-16','2026-10-17','2026-10-18']);
  assert.deepEqual(daysForRun(new Date('2026-10-20T07:00:00Z')),['2026-10-17','2026-10-18','2026-10-19']);
  assert.deepEqual(daysForRun(new Date('2026-10-19T07:00:00Z'),'2026-10-18'),['2026-10-16','2026-10-17','2026-10-18']);
});
test('canonical alias table does not guess',()=>{assert.equal(canonicalTeam('Man City'),'Manchester City');assert.equal(canonicalTeam('Manchester C'),null);assert.equal(canonicalTeam('Coventry'),'Coventry City');assert.equal(canonicalTeam('Sunderland AFC'),'Sunderland');});
test('fixture final and score gates',()=>{
  assert.equal(fixtureFromFotmob(rawFixture,f.date).score,'2-1');
  assert.equal(fixtureFromFotmob({...rawFixture,status:{...rawFixture.status,finished:false}},f.date).error,'not_final');
  assert.equal(fixtureFromFotmob({...rawFixture,away:{name:'Chelsea'}},f.date).error,'score_missing');
  assert.equal(fixtureFromFotmob({...rawFixture,home:{name:'Unknown',score:2}},f.date).error,'team_unresolved');
  const result=leagueFixtures({leagues:[{id:47,name:'Premier League',matches:[rawFixture]}]},f.date);
  assert.equal(result.matches.length,1);
  assert.throws(()=>leagueFixtures({leagues:[]},f.date),/absent/);
});
test('extract only explicit reported numeric match stats; reject unnamed xG model',()=>{
  const result=parseStats({content:{stats:{Periods:{All:{stats:[{title:'Shots',stats:[
    {title:'Total shots',stats:['13','8']},{title:'Ball possession',stats:['56%','44%']},
    {title:'Expected goals (xG)',stats:['1.65','0.81']},{title:'Unknown index',stats:['1','2']}]}]}}}}},f);
  assert.equal(result.raw.length,6);
  const output=normalize([f],result.raw,[],{window:'test'});
  assert.equal(output.tally.counted,4);assert.equal(output.tally.estimates,0);
  assert.equal(output.tally.rejected,2);assert.equal(output.rejected[0].reason,'model_unnamed');
  assert.equal(output.matches[0].counted.find(x=>x.field==='possession').value,'56%');
});
test('source conflict rejects both sides, never arbitrates',()=>{
  const input=[raw(1,{kind:'counted',field:'shots',side:'home',value:8}),raw(2,{kind:'counted',field:'shots',side:'home',value:9})];
  const out=normalize([f],input);
  assert.equal(out.tally.counted,0);assert.deepEqual(out.rejected.map(x=>x.reason),['sources_disagree','sources_disagree']);
});
test('strict E priority over D, followed by a narrow exact shadow quote',()=>{
  const input=[raw(1,{kind:'text',text:'Arsenal completed a comeback but then reported an injury'}),
    raw(2,{kind:'text',text:'Arsenal came from behind to beat Chelsea'})];
  const out=normalize([f],input);
  assert.equal(out.tally.refused,1);assert.equal(out.tally.shadow,1);
  assert.equal(out.matches[0].shadow_signals[0].quote,'came from behind');
  assert.equal(out.matches[0].refused[0].reason,'unlicensed_context');
});
test('no licensed claim is rejected; invalid double classification fails validation',()=>{
  const input=[raw(1,{kind:'text',text:'Arsenal and Chelsea played on Sunday.'})];
  const out=normalize([f],input);assert.equal(out.rejected[0].reason,'no_licensed_claim');
  out.matches[0].counted.push({match:matchKey(f),field:'shots',value:2,side:'home',source_item:input[0].id});
  assert.throws(()=>validate(out,input));
});
test('RSS extraction preserves publisher link; redirects and unrelated host not admitted',()=>{
  const xml='<rss><channel><item><title>Arsenal beat Chelsea</title><link>https://talksport.com/football/test</link><description>A late winner &amp; comeback</description><pubDate>Sun, 18 Oct 2026 22:00:00 GMT</pubDate></item></channel></rss>';
  assert.equal(parseRss(xml)[0].description,'A late winner & comeback');
  assert.equal(exactApprovedUrl(parseRss(xml)[0].url,'talksport.com'),true);
  assert.equal(exactApprovedUrl('https://talksport.com.evil.example/p','talksport.com'),false);
  const wrapped='http://www.bing.com/news/apiclick.aspx?url='+encodeURIComponent('https://www.bbc.com/sport/football/live/123');
  assert.equal(publisherUrl(wrapped,'bbc.com'),'https://www.bbc.com/sport/football/live/123');
  assert.equal(publisherUrl(wrapped,'theguardian.com'),null);
  assert.equal(publisherUrl('https://evil.example/?url=https%3A%2F%2Fwww.bbc.com%2Fsport','bbc.com'),null);
  assert.ok(discoverQuery(f,'talksport.com').startsWith('https://www.bing.com/'));
});

import { discoverFixtures } from '../scripts/pl-evidence/collect.mjs';
import { driveToken, uploadJson } from '../scripts/pl-evidence/drive.mjs';

test('independent fixture scorer refuses both conflicting results', async () => {
  const expected = { date: '20261018', leagues: [{ id: 47, ccode: 'ENG', name: 'Premier League', matches: [rawFixture] }] };
  const result = await discoverFixtures(['2026-10-18'], {
    footballDataKey: 'FAKE',
    req: async (url) => url.includes('football-data.org') ? {
      matches: [{ status: 'FINISHED', utcDate: '2026-10-18T15:00:00Z',
        homeTeam: { name: 'Arsenal FC' }, awayTeam: { name: 'Chelsea FC' },
        score: { fullTime: { home: 2, away: 0 } } }],
    } : expected,
  });
  assert.equal(result.matches.length, 0);
  assert.equal(result.rejected.filter(x => x.reason === 'sources_disagree').length, 2);
  assert.ok(result.rejected.some(x => x.item.includes('2-1')));
  assert.ok(result.rejected.some(x => x.item.includes('2-0')));
});

test('Drive OAuth secret produces bearer token, then verifies JSON bytes before success', async () => {
  const creds={client_id:'ID',client_secret:'CLIENT_SECRET',refresh_token:'REFRESH_TOKEN'};
  let stored=''; let count=0;
  const fakeRequest=async (url,options={})=>{
    count++;
    if(url==='https://oauth2.googleapis.com/token') {
      assert.equal(options.method,'POST');
      assert.equal(options.body.get('grant_type'),'refresh_token');
      return {ok:true,json:async()=>({access_token:'BEARER'})};
    }
    assert.equal(options.headers.Authorization,'Bearer BEARER');
    if(url.includes('/drive/v3/files/FOLDER_ID?'))return {ok:true,json:async()=>({id:'FOLDER_ID',mimeType:'application/vnd.google-apps.folder',capabilities:{canAddChildren:true}})};
    if(url.includes('/drive/v3/files?q='))return {ok:true,json:async()=>({files:[]})};
    if(url.includes('/upload/drive/v3/files')){
      stored=options.body.split('\r\nContent-Type: application/json\r\n\r\n')[1].split('\r\n--')[0];
      return {ok:true,json:async()=>({id:'NEW_ID',name:'test-window.json',mimeType:'application/json',parents:['FOLDER_ID']})};
    }
    if(url.includes('/drive/v3/files/NEW_ID?'))return {ok:true,text:async()=>stored};
    throw Error(`Unexpected URL: ${url}`);
  };
  const token=await driveToken(creds,fakeRequest);
  assert.equal(token,'BEARER');
  const result=await uploadJson('test-window.json',{window:'2026-10-16 to 2026-10-18'},
    {credentials:creds,folderId:'FOLDER_ID',request:fakeRequest});
  assert.equal(result.id,'NEW_ID');
  assert.ok(count>=5);
  assert.ok(result.sha256.length===64);
});

test('existing Drive filenames fail when stored bytes differ; never overwrite', async () => {
  let invokedPost=false;
  const req=async (url,options={})=>{
    if(url==='https://oauth2.googleapis.com/token')return {ok:true,json:async()=>({access_token:'BEARER'})};
    if(url.includes('/drive/v3/files/FOLDER_ID?'))return {ok:true,json:async()=>({id:'FOLDER_ID',mimeType:'application/vnd.google-apps.folder',capabilities:{canAddChildren:true}})};
    if(url.includes('/drive/v3/files?q='))return {ok:true,json:async()=>({files:[{id:'OLD',name:'test-window.json',mimeType:'application/json',parents:['FOLDER_ID']}]})};
    if(url.includes('/drive/v3/files/OLD?'))return {ok:true,text:async()=>'{"stale":true}\n'};
    if(options.method==='POST')invokedPost=true;
    throw Error('Unexpected request');
  };
  await assert.rejects(uploadJson('test-window.json',{window:'fresh'},
    {credentials:{client_id:'ID',client_secret:'SECRET',refresh_token:'TOKEN'},folderId:'FOLDER_ID',request:req}),/mismatch/);
  assert.equal(invokedPost,false);
});
import { fixtureFromEspn, espnFixtures, parseEspnStats } from '../scripts/pl-evidence/core.mjs';
import { collectMatchDetails } from '../scripts/pl-evidence/collect.mjs';
import { apiFootballFixtures, parseApiFootballStats, parseFootballDataStats } from '../scripts/pl-evidence/core.mjs';

test('API-Football recorded fixture and statistics structures preserve observed values',()=>{
  const payload={errors:[],response:[{league:{id:39},fixture:{id:123,date:'2026-10-18T15:00:00Z',status:{short:'FT'}},
    teams:{home:{name:'Arsenal'},away:{name:'Chelsea'}},goals:{home:2,away:1}}]};
  const fixtures=apiFootballFixtures(payload,['2026-10-18']);
  assert.equal(fixtures.matches.length,1);
  assert.equal(fixtures.matches[0].score,'2-1');
  const stats=parseApiFootballStats({errors:[],response:[
    {team:{name:'Arsenal'},statistics:[{type:'Total Shots',value:14},{type:'Ball Possession',value:'54%'},{type:'expected goals',value:'1.40'}]},
    {team:{name:'Chelsea'},statistics:[{type:'Total Shots',value:9}]}
  ]},fixtures.matches[0]);
  assert.equal(stats.raw.length,4);
  assert.equal(stats.raw.find(x=>x.field==='possession').value,'54%');
  const normalized=normalize(fixtures.matches,stats.raw);
  assert.equal(normalized.tally.counted,3);
  assert.equal(normalized.rejected[0].reason,'model_unnamed');
});

test('Sunderland AFC fixture is resolved without guessing a score',()=>{
  const parsed=apiFootballFixtures({errors:[],response:[{league:{id:39},fixture:{id:124,date:'2026-10-18T13:00:00Z',status:{short:'FT'}},
    teams:{home:{name:'AFC Bournemouth'},away:{name:'Sunderland AFC'}},goals:{home:2,away:0}}]},['2026-10-18']);
  assert.equal(parsed.matches.length,1);
  assert.equal(parsed.matches[0].away,'Sunderland');
  assert.equal(parsed.matches[0].score,'2-0');
});

test('football-data match detail accepts only present observed statistics',async()=>{
  const fixture={...f,provider_id:456,source_domain:'football-data.org'};
  const detail={id:456,status:'FINISHED',utcDate:'2026-10-18T15:00:00Z',
    homeTeam:{name:'Arsenal FC',statistics:{shots:14,shots_on_goal:6,ball_possession:55,red_cards:null}},
    awayTeam:{name:'Chelsea FC',statistics:{shots:8,shots_on_goal:3,ball_possession:45}},
    score:{fullTime:{home:2,away:1}}};
  const parsed=parseFootballDataStats(detail,fixture);
  assert.equal(parsed.raw.length,6);
  assert.equal(parsed.raw.find(x=>x.field==='possession'&&x.side==='home').value,'55%');
  assert.ok(!parsed.raw.some(x=>x.field==='red_cards'));
  const collected=await collectMatchDetails([fixture],{footballDataKey:'KEY',req:async(url,opt)=>{
    assert.ok(url.endsWith('/matches/456'));assert.equal(opt.headers['X-Auth-Token'],'KEY');return detail;
  }});
  assert.equal(collected.raw.length,6);
  assert.equal(normalize([fixture],collected.raw).tally.counted,6);
});

test('football-data events keep two goals distinct and preserve assists and bookings',()=>{
  const fixture={...f,provider_id:456,source_domain:'football-data.org'};
  const detail={status:'FINISHED',utcDate:'2026-10-18T15:00:00Z',
    homeTeam:{name:'Arsenal FC'},awayTeam:{name:'Chelsea FC'},score:{fullTime:{home:2,away:1}},
    goals:[
      {minute:12,team:{name:'Arsenal FC'},scorer:{name:'Player One'},assist:{name:'Player Two'},score:{home:1,away:0}},
      {minute:66,team:{name:'Arsenal FC'},scorer:{name:'Player Three'},assist:null,score:{home:2,away:0}},
    ],bookings:[{minute:70,team:{name:'Chelsea FC'},player:{id:9,name:'Player Four'},card:'YELLOW'}]};
  const raw=parseFootballDataStats(detail,fixture).raw;
  assert.equal(raw.length,4);
  const out=normalize([fixture],raw);
  assert.equal(out.tally.counted,4);
  assert.equal(out.matches[0].counted.filter(x=>x.field==='scorer').length,2);
  assert.equal(out.tally.rejected,0);
});

test('two authenticated feeds corroborate a result after public endpoints fail',async()=>{
  const result=await discoverFixtures(['2026-10-18'],{
    apiFootballKey:'API_KEY',footballDataKey:'DATA_KEY',
    req:async(url)=>{
      if(url.includes('football-data.org'))return {matches:[{id:123,utcDate:'2026-10-18T15:00:00Z',status:'FINISHED',homeTeam:{name:'Arsenal FC'},awayTeam:{name:'Chelsea FC'},score:{fullTime:{home:2,away:1}}}]};
      if(url.includes('api-sports.io'))return {errors:[],response:[{league:{id:39},fixture:{id:777,date:'2026-10-18T15:00:00Z',status:{short:'FT'}},teams:{home:{name:'Arsenal'},away:{name:'Chelsea'}},goals:{home:2,away:1}}]};
      throw Error('HTTP 403');
    },
  });
  assert.equal(result.matches.length,1);
  assert.equal(result.matches[0].source_domain,'api-football.com');
  assert.ok(!result.errors.some(x=>x.includes('single-source')));
  const detail=await collectMatchDetails(result.matches,{apiFootballKey:'API_KEY',req:async()=>({errors:[],response:[
    {team:{name:'Arsenal'},statistics:[{type:'Total Shots',value:14}]},
    {team:{name:'Chelsea'},statistics:[{type:'Total Shots',value:9}]}
  ]})});
  assert.equal(detail.raw.length,2);
});

const espnFixture = {
  id:'1234567', date:'2026-10-18T15:00:00Z', status:{type:{completed:true}},
  competitions:[{competitors:[
    {homeAway:'away',team:{displayName:'Chelsea'},score:'1'},
    {homeAway:'home',team:{displayName:'Arsenal'},score:'2'},
  ]}],
};
test('ESPN auxiliary scoreboard confirms completed date, sides and exact score',()=>{
  const match=fixtureFromEspn(espnFixture,'2026-10-18');
  assert.equal(match.home,'Arsenal'); assert.equal(match.away,'Chelsea');
  assert.equal(match.score,'2-1'); assert.equal(match.source_domain,'espn.com');
  assert.equal(espnFixtures({events:[espnFixture]},'2026-10-18').matches.length,1);
  assert.equal(fixtureFromEspn({...espnFixture,status:{type:{completed:false}}},'2026-10-18').error,'not_final');
  assert.equal(fixtureFromEspn({...espnFixture,competitions:[{competitors:[]}]},'2026-10-18').error,'team_unresolved');
  assert.throws(()=>espnFixtures({events:null},'2026-10-18'),/schema/);
});
test('FotMob HTTP 404 falls back to ESPN with source manifest, not a fictional FotMob result',async()=>{
  const found=await discoverFixtures(['2026-10-18'],{
    req:async url=>{
      if(url.includes('fotmob.com'))throw Error('HTTP 404');
      if(url.includes('site.api.espn.com'))return {events:[espnFixture]};
      throw Error('unexpected request');
    },
  });
  assert.equal(found.matches.length,1);
  assert.equal(found.matches[0].source_domain,'espn.com');
  assert.ok(found.source_status.some(x=>x.domain==='fotmob.com' && x.status==='error'));
  assert.ok(found.source_status.some(x=>x.domain==='espn.com' && x.status==='found'));
  assert.ok(found.errors.includes('FOOTBALL_DATA_KEY not set; independent fixture/score reconciliation unavailable'));
  assert.ok(!found.errors.some(x=>x.includes('HTTP 404')));
});
test('ESPN boxscore maps only literal reported statistics to the correct side',async()=>{
  const fixture=fixtureFromEspn(espnFixture,'2026-10-18');
  const detail={boxscore:{teams:[
    {team:{displayName:'Arsenal'},statistics:[
      {name:'totalShots',displayValue:'14'},
      {name:'possessionPct',displayValue:'53%'},
      {name:'expectedGoals',displayValue:'1.4'},
    ]},
    {team:{displayName:'Chelsea'},statistics:[
      {name:'totalShots',displayValue:'8'},
    ]},
  ]}};
  const parsed=parseEspnStats(detail,fixture);
  assert.equal(parsed.errors.length,0);
  assert.equal(parsed.raw.length,3);
  assert.equal(parsed.raw.filter(x=>x.side==='home').length,2);
  assert.ok(parsed.raw.some(x=>x.field==='possession'&&x.value==='53%'));
  assert.ok(!parsed.raw.some(x=>x.field==='xg'));
  const fetched=await collectMatchDetails([fixture],{req:async url=>{
    assert.ok(url.includes('summary?event=1234567'));return detail;
  }});
  assert.equal(fetched.raw.length,3);
  assert.equal(fetched.coverage[0].domain,'espn.com');
});
test('Drive 403 returns its safe machine-readable reason and no token/body',async()=>{
  const req=async (url,options={})=>{
    if(url==='https://oauth2.googleapis.com/token')return {ok:true,json:async()=>({access_token:'SECRET_ACCESS_TOKEN'})};
    if(url.includes('/drive/v3/files/FOLDER_ID?'))return {
      ok:false,status:403,
      json:async()=>({error:{errors:[{reason:'insufficientPermissions',message:'sensitive account contents'}]}}),
    };
    throw Error('Unexpected call');
  };
  await assert.rejects(
    uploadJson('test-window.json',{window:'2026-10-18'},{
      credentials:{client_id:'ID',client_secret:'SECRET',refresh_token:'TOKEN'},
      folderId:'FOLDER_ID',request:req,
    }),
    e=>e.message==='Drive folder preflight HTTP 403 reason=insufficientPermissions',
  );
});

test('Drive accessNotConfigured compares project identity without disclosing identifiers',async()=>{
  const req=async(url)=>url==='https://oauth2.googleapis.com/token'
    ?{ok:true,json:async()=>({access_token:'ACCESS_TOKEN'})}
    :{ok:false,status:403,json:async()=>({error:{errors:[{reason:'accessNotConfigured'}],
      message:'Google Drive API has not been used in project 222222 before'}})};
  await assert.rejects(uploadJson('test-window.json',{window:'test'},{
    credentials:{client_id:'111111-example.apps.googleusercontent.com',client_secret:'SECRET',refresh_token:'TOKEN'},
    folderId:'FOLDER_ID',request:req,
  }),error=>error.message==='Drive folder preflight HTTP 403 reason=accessNotConfigured oauth_project_match=no');
});

test('Authenticated football-data registry recovers blocked FotMob and ESPN without inventing independent verification',async()=>{
  const match={id:123,utcDate:'2026-10-18T15:00:00Z',status:'FINISHED',
    homeTeam:{name:'Arsenal FC'},awayTeam:{name:'Chelsea FC'},
    score:{fullTime:{home:2,away:1}}};
  const res=await discoverFixtures(['2026-10-18'],{
    footballDataKey:'PRESENT',
    req:async(url,options)=>{
      if(url.includes('football-data.org')){
        assert.equal(options.headers['X-Auth-Token'],'PRESENT');
        return {matches:[match]};
      }
      if(url.includes('fotmob.com'))throw Error('HTTP 404');
      if(url.includes('espn.com'))throw Error('HTTP 403');
      throw Error('Unexpected endpoint');
    },
  });
  assert.equal(res.matches.length,1);
  assert.equal(res.matches[0].source_domain,'football-data.org');
  assert.equal(res.matches[0].score,'2-1');
  assert.ok(res.errors.some(e=>e.includes('single-source finished fixture')));
  assert.ok(res.source_status.some(e=>e.domain==='fotmob.com'&&e.status==='error'));
  assert.ok(res.source_status.some(e=>e.domain==='espn.com'&&e.status==='error'));
  const detail=await collectMatchDetails(res.matches,{req:async()=>{throw Error('not allowed')}});
  assert.equal(detail.raw.length,0);
  assert.equal(detail.coverage[0].status,'not_attempted');
});

const publicRecovery = ({fotmob=[], espn=[espnFixture], goals=2, denied={plan:'Free plans do not have access to this season, try from 2022 to 2024.'}}={}) =>
  discoverFixtures(['2026-10-18'],{
    footballDataKey:'TEST',apiFootballKey:'TEST',
    req:async url=>{
      if(url.includes('football-data.org'))return {matches:[{id:123,utcDate:espnFixture.date,status:'FINISHED',
        homeTeam:{name:'Arsenal FC'},awayTeam:{name:'Chelsea FC'},score:{fullTime:{home:goals,away:1}}}]};
      if(url.includes('api-sports.io'))return {response:[],errors:denied};
      if(url.includes('fotmob.com'))return {leagues:[{id:47,matches:fotmob}]};
      if(url.includes('espn.com'))return {events:espn};
      throw Error('Unexpected endpoint');
    },
  });
test('a season restriction uses ESPN for a missing FotMob fixture only with exact independent proof',async()=>{
  const result=await publicRecovery();
  assert.deepEqual(result.errors,[]);
  assert.match(result.warnings[0],/plan: Free plans/);
  assert.deepEqual(result.verification[0].providers,['espn.com','football-data.org']);
  assert.equal(result.matches[0].provider_id,espnFixture.id);
  const fotmob=await publicRecovery({fotmob:[rawFixture]});
  assert.deepEqual(fotmob.errors,[]);
  assert.deepEqual(fotmob.verification[0].providers,['football-data.org','fotmob.com']);
  assert.equal(fotmob.source_status.some(x=>x.domain==='espn.com'),false);
});
test('a season restriction never clears missing, disputed or mixed provider failures',async()=>{
  const missing=await publicRecovery({espn:[]});
  assert.match(missing.errors.join(' '),/single-source/);
  assert.match(missing.errors.join(' '),/plan: Free plans/);
  const conflict=await publicRecovery({goals:1});
  assert.equal(conflict.matches.length,0);
  assert.match(conflict.errors.join(' '),/score conflict/);
  const mixed=await publicRecovery({denied:{plan:'Free plans do not have access to this season',token:'Invalid'}});
  assert.match(mixed.errors.join(' '),/token: Invalid/);
});

import {finalResult,leagueStats,leagueWindow} from '../scripts/pl-evidence/league.mjs';
const finalRow={period:'FullTime',resultType:'NormalResult',season:'2026',competitionId:'8',
  matchId:'12',kickoff:'2026-10-18 16:00:00',kickoffTimezoneString:'Europe/London',kickoffTimezone:'BST',
  homeTeam:{name:'Arsenal',score:2,id:'8'},awayTeam:{name:'Chelsea',score:1,id:'9'}};
test('official proof needs a complete calendar, final score and exact independent agreement',async()=>{
  const page={pagination:{_next:null},data:Array.from({length:380},(_,i)=>({...finalRow,matchId:String(i+1),period:i===11?'FullTime':'Fixture'}))};
  await assert.rejects(leagueWindow(['2026-10-18'],async()=>({...page,data:[finalRow]})),/Incomplete/);
  assert.throws(()=>finalResult({...finalRow,period:'HalfTime'}));
  assert.throws(()=>finalResult({...finalRow,season:'2025'}));
  const run=home=>discoverFixtures(['2026-10-18'],{footballDataKey:'TEST',apiFootballKey:'TEST',req:async(url,options)=>{
    if(url.includes('football-data.org'))return {matches:[{id:91,utcDate:'2026-10-18T15:00:00Z',status:'FINISHED',
      homeTeam:{name:'Arsenal'},awayTeam:{name:'Chelsea'},score:{fullTime:{home,away:1}}}]};
    if(url.includes('api-sports.io'))return {response:[],errors:{plan:'Free plans do not have access to this season, try from 2022 to 2024.'}};
    assert.equal(options,undefined);
    return page;
  }});
  const success=await run(2);
  assert.deepEqual(success.errors,[]);
  assert.deepEqual(success.verification[0].providers,['football-data.org','premierleague.com']);
  assert.equal(success.matches[0].provider_id,'12');
  assert.equal(success.matches[0].kickoffAt,'2026-10-18T15:00:00.000Z');
  const conflict=await run(1);
  assert.equal(conflict.matches.length,0);
  assert.match(conflict.errors.join(' '),/score conflict/);
});
test('league measurements require the same team IDs and final goals on both sides',()=>{
  const match=finalResult(finalRow);
  const rows=[{side:'Home',teamId:'8',stats:{goals:2,saves:0}},{side:'Away',teamId:'9',stats:{goals:1,wonCorners:4}}];
  assert.deepEqual(leagueStats(rows,match).map(i=>i.value),[0,4]);
  assert.throws(()=>leagueStats([{...rows[0],teamId:'9'},rows[1]],match));
  assert.throws(()=>leagueStats([rows[0],{...rows[1],stats:{goals:0}}],match));
});

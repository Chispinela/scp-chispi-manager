const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const b=require('../src/steam-branches');
const {ServerManager}=require('../src/core');

const appInfo=`Redirecting stderr to 'C:\\steamcmd\\logs\\stderr.txt'
Connecting anonymously to Steam Public...OK
AppID : 996560, change number : 31000000/0, last change : Mon Dec  1 10:00:00 2026
"996560"
{
	"common"
	{
		"name"		"SCP: Secret Laboratory Dedicated Server"
		"gameid"		"996560"
	}
	"config"
	{
		"launch" { "0" { "executable" "LocalAdmin.exe" } }
	}
	"depots"
	{
		"996562" { "maxsize" "123" }
		"branches"
		{
			"public"
			{
				"buildid"		"20000001"
				"timeupdated"		"1764583200"
			}
			"public-beta"
			{
				"buildid"		"20000077"
				"description"		"Public \\"beta\\" test"
				"pwdrequired"		"1"
				"timeupdated"		"1765000000"
			}
			"previous-release"
			{
				"buildid"		"19999999"
				"timeupdated"		"1760000000"
			}
		}
	}
}`;
test('app_info_print branches are parsed with build ids, password flags and public first',()=>{
 const list=b.parseAppInfoBranches(appInfo);
 assert.deepEqual(list.map(x=>x.name),['public','previous-release','public-beta']);
 const beta=list.find(x=>x.name==='public-beta');
 assert.equal(beta.buildId,'20000077');assert.equal(beta.passwordRequired,true);assert.equal(beta.description,'Public "beta" test');
 assert.equal(list[0].passwordRequired,false);assert.equal(list[0].updated,new Date(1764583200000).toISOString());
 assert.deepEqual(b.parseAppInfoBranches('Connecting anonymously... FAILED'),[]);
});
test('appmanifest reports installed build and beta key, defaulting to public',()=>{
 const beta=`"AppState"\n{\n\t"appid"\t\t"996560"\n\t"buildid"\t\t"20000077"\n\t"LastUpdated"\t\t"1765000000"\n\t"UserConfig"\n\t{\n\t\t"BetaKey"\t\t"public-beta"\n\t}\n}`;
 assert.deepEqual(b.parseAppManifest(beta),{buildId:'20000077',branch:'public-beta',updated:new Date(1765000000000).toISOString()});
 assert.equal(b.parseAppManifest(`"AppState"{"appid" "996560" "buildid" "1" "UserConfig"{}}`).branch,'public');
 assert.equal(b.parseAppManifest('garbage'),null);
});
test('SteamCMD arguments always name the branch and hide the beta password in logs',()=>{
 assert.deepEqual(b.appUpdateArgs('C:\\S\\game'),['+force_install_dir','C:\\S\\game','+login','anonymous','+app_update','996560','-beta','public','validate','+quit']);
 const args=b.appUpdateArgs('C:\\Mis servidores\\game','public-beta','s3cr3t!pw');
 assert.deepEqual(args.slice(6),['-beta','public-beta','-betapassword','s3cr3t!pw','validate','+quit']);
 const shown=b.describeArgs(args);assert.ok(!shown.includes('s3cr3t!pw'));assert.ok(shown.includes('"C:\\Mis servidores\\game"'));assert.ok(shown.includes('-betapassword ********'));
});
test('branch names and beta passwords are validated before reaching SteamCMD',()=>{
 for(const ok of ['public','public-beta','labapi_beta','14.1.0'])assert.equal(b.isValidBranch(ok),true,ok);
 for(const bad of ['','-beta','a b','x"y','+quit','a'.repeat(65)])assert.equal(b.isValidBranch(bad),false,bad);
 assert.equal(b.isValidBetaPassword('Hunter2!'),true);
 for(const bad of ['','with space','quo"te','a'.repeat(129)])assert.equal(b.isValidBetaPassword(bad),false,bad);
 assert.equal(b.normalizeBranch('  '),'public');
 assert.equal(b.steamBranchError("ERROR! Failed to install app '996560' (Invalid beta password)"),'betaPasswordInvalid');
 assert.equal(b.steamBranchError(' Update state (0x61) downloading, progress: 42.81'),null);
});
test('profiles store the branch, hide the password cipher and reject invalid branches',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'chispi-branch-'));
 try{
  const m=await new ServerManager(path.join(dir,'data'),path.join(dir,'lib')).init();
  const s=await m.create({name:'Beta',port:7801,eula:true,branch:'public-beta',betaPassword:'Y2lwaGVy'});
  let snap=m.snapshot().servers[0];
  assert.equal(snap.branch,'public-beta');assert.equal(snap.hasBetaPassword,true);assert.equal(snap.betaPassword,undefined);
  await m.setBranch(s.id,'',undefined);snap=m.snapshot().servers[0];assert.equal(snap.branch,'public');assert.equal(snap.hasBetaPassword,true);
  await m.setBranch(s.id,'public','');assert.equal(m.snapshot().servers[0].hasBetaPassword,false);
  await assert.rejects(m.setBranch(s.id,'bad branch'),{code:'branchInvalid'});
  await assert.rejects(m.create({name:'X',port:7802,eula:true,branch:'+quit'}),{code:'branchInvalid'});
  m.branchInfo={list:[{name:'locked',passwordRequired:true}],checkedAt:''};await m.setBranch(s.id,'locked');
  await assert.rejects(m.install(s.id),{code:'betaPasswordRequired'});
  const legacy=await m.create({name:'Old',port:7803,eula:true});delete legacy.branch;
  assert.equal(m.snapshot().servers.find(x=>x.id===legacy.id).branch,'public');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

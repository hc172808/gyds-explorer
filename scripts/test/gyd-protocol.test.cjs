const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const solc = require('solc');
const ganache = require('ganache');
const { BrowserProvider, ContractFactory, MaxUint256 } = require('ethers');
const root = path.resolve(__dirname, '../..');
let rpc, provider, governance, user, pauser, controller, token, math, compiled;
const U = 10n ** 18n;
const G = 10n ** 6n;
const harness = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
import {GYDToken} from "contracts/gyd/GYDToken.sol";
import {ReserveMath} from "contracts/gyd/ReserveMath.sol";
// TEST ONLY: deliberately bypasses production controller reserve checks.
contract ControllerHarness {
 function mint(GYDToken t,address to,uint256 amount) external { t.mint(to,amount); }
 function burn(GYDToken t,address from,uint256 amount) external { t.burnFrom(from,amount); }
}
contract MathHarness {
 function value(uint256 b,uint8 d,uint256 p,uint256 h) external pure returns(uint256){return ReserveMath.riskAdjustedValue(b,d,p,h);}
 function capacity(uint256 r,uint256 l,uint256 s,uint256 t) external pure returns(uint256){return ReserveMath.mintCapacity(r,l,s,t);}
 function backed(uint256 r,uint256 l,uint256 s) external pure returns(bool){return ReserveMath.isBacked(r,l,s);}
 function redeem(uint256 a,uint8 d,uint256 p,uint256 f) external pure returns(uint256){return ReserveMath.redemptionOutput(a,d,p,f);}
}`;
before(async () => {
 const sources = Object.fromEntries(['GYDToken.sol', 'ReserveMath.sol'].map(n => [`contracts/gyd/${n}`, {content:fs.readFileSync(path.join(root,'contracts/gyd',n),'utf8')} ]));
 sources['Harness.sol'] = {content:harness};
 compiled = JSON.parse(solc.compile(JSON.stringify({language:'Solidity',sources,settings:{evmVersion:'paris',optimizer:{enabled:true,runs:200},outputSelection:{'*':{'*':['abi','evm.bytecode.object']}}}}), {import: n => { try { return {contents:fs.readFileSync(require.resolve(n,{paths:[root]}),'utf8')}; } catch {return {error:`Missing import ${n}`};} }}));
 assert.deepEqual((compiled.errors || []).filter(e=>e.severity==='error'), [], 'Solidity compile errors');
 rpc = ganache.provider({logging:{quiet:true},chain:{chainId:198282,hardfork:'london'},wallet:{totalAccounts:4}});
 provider = new BrowserProvider(rpc, undefined, {cacheTimeout:-1});
 governance = await provider.getSigner(0); user = await provider.getSigner(1); pauser = await provider.getSigner(2);
 controller = await deploy('Harness.sol','ControllerHarness',governance,[]);
 math = await deploy('Harness.sol','MathHarness',governance,[]);
 token = await deploy('contracts/gyd/GYDToken.sol','GYDToken',governance,[await controller.getAddress(),await governance.getAddress(),await pauser.getAddress()]);
});
after(async () => {if(provider) provider.destroy(); if(rpc) await rpc.disconnect();});
async function deploy(file,name,signer,args){ const a=compiled.contracts[file][name]; const c=await new ContractFactory(a.abi,'0x'+a.evm.bytecode.object,signer).deploy(...args); await c.waitForDeployment(); return c; }
async function sent(tx){await (await tx).wait();}

test('GYD deploys with six decimals and zero initial supply',async()=>{
 assert.equal(await token.name(),'GYD'); assert.equal(await token.symbol(),'GYD'); assert.equal(await token.decimals(),6n); assert.equal(await token.totalSupply(),0n);
});
test('administrator and user cannot mint directly',async()=>{
 await assert.rejects(token.mint(await user.getAddress(),G)); await assert.rejects(token.connect(user).mint(await user.getAddress(),G));
 assert.equal(await token.totalSupply(),0n);
});
test('controller configuration rejects zero and administrator overlap',async()=>{
 await assert.rejects(deploy('contracts/gyd/GYDToken.sol','GYDToken',governance,['0x0000000000000000000000000000000000000000',await governance.getAddress(),await pauser.getAddress()]));
 await assert.rejects(deploy('contracts/gyd/GYDToken.sol','GYDToken',governance,[await governance.getAddress(),await governance.getAddress(),await pauser.getAddress()]));
});
test('EOA controller cannot mint even when its address is configured',async()=>{
 const isolated=await deploy('contracts/gyd/GYDToken.sol','GYDToken',governance,[await user.getAddress(),await governance.getAddress(),await pauser.getAddress()]);
 await assert.rejects(isolated.connect(user).mint(await user.getAddress(),G));
});
test('only immutable contract controller mints exact raw amounts with events',async()=>{
 const receipt=await (await controller.mint(token.target,await user.getAddress(),1234567n)).wait();
 assert.equal(await token.balanceOf(await user.getAddress()),1234567n); assert.equal(await token.totalSupply(),1234567n);
 const events=receipt.logs.flatMap(l=>{try{return [token.interface.parseLog(l)?.name]}catch{return []}});
 assert.ok(events.includes('Minted')); assert.ok(events.includes('Transfer'));
 await assert.rejects(controller.mint(token.target,await user.getAddress(),0));
});
test('burn requires user allowance and cannot spend the same supply twice',async()=>{
 await assert.rejects(controller.burn(token.target,await user.getAddress(),G));
 await sent(token.connect(user).approve(controller.target,G));
 await sent(controller.burn(token.target,await user.getAddress(),G));
 assert.equal(await token.totalSupply(),234567n); assert.equal(await token.allowance(await user.getAddress(),controller.target),0n);
 await assert.rejects(controller.burn(token.target,await user.getAddress(),G));
});
test('emergency pause blocks mint, burn and transfer; only governance recovers',async()=>{
 await assert.rejects(token.connect(user).pause()); await sent(token.connect(pauser).pause());
 await assert.rejects(controller.mint(token.target,await user.getAddress(),G));
 await assert.rejects(token.connect(user).transfer(await governance.getAddress(),1));
 await assert.rejects(controller.burn(token.target,await user.getAddress(),1));
 await assert.rejects(token.connect(pauser).unpause()); await sent(token.unpause());
 await sent(token.connect(user).transfer(await governance.getAddress(),1));
});
test('approved collateral valuation normalizes decimals and applies risk haircut',async()=>{
 assert.equal(await math.value(1000n*G,6,U,500),950n*U);
 assert.equal(await math.value(1000n*U,18,U,500),950n*U);
});
test('1000 verified USD permits 1000 GYD at minimum but only 909.090909 at target',async()=>{
 assert.equal(await math.capacity(1000n*U,0,0,10000),1000n*G);
 assert.equal(await math.capacity(1000n*U,0,0,11000),909090909n);
});
test('haircuts, existing supply and burned pending redemptions reduce issuance',async()=>{
 assert.equal(await math.capacity(950n*U,50n*U,100n*G,11000),718181818n);
 assert.equal(await math.capacity(100n*U,100n*U,0,11000),0n);
 assert.equal(await math.capacity(100n*U,101n*U,0,11000),0n);
 assert.equal(await math.capacity(100n*U,0,101n*G,10000),0n);
});
test('insufficient backing and liabilities fail closed, including a one-unit boundary',async()=>{
 assert.equal(await math.backed(U,0,G),true); assert.equal(await math.backed(U-1n,0,G),false);
 assert.equal(await math.backed(U,U+1n,0),false); assert.equal(await math.backed(U,0,MaxUint256),false);
});
test('depegged collateral reduces value; redemption uses actual verified price and fees',async()=>{
 assert.equal(await math.value(1000n*G,6,U/2n,0),500n*U);
 assert.equal(await math.redeem(100n*G,6,U,100),99n*G);
 assert.equal(await math.redeem(100n*G,6,U/2n,100),198n*G);
 assert.equal(await math.redeem(100n*G,18,2n*U,0),50n*U);
});
test('invalid prices, precision, haircuts, fees and targets are rejected',async()=>{
 await assert.rejects(math.value(G,6,0,0)); await assert.rejects(math.value(G,19,U,0)); await assert.rejects(math.value(G,6,U,10001));
 await assert.rejects(math.capacity(U,0,0,9999)); await assert.rejects(math.redeem(G,6,0,0));
 await assert.rejects(math.redeem(G,19,U,0)); await assert.rejects(math.redeem(G,6,U,10001));
});
test('deterministic arithmetic fuzz: capacity stays backed and below 110% target',async()=>{
 let seed=198282n;
 for(let i=0;i<32;i++){
  seed=(seed*1103515245n+12345n)%2147483648n;
  const reserves=seed*U+BigInt(i); const liabilities=(seed%13n)*U; const supply=(seed%97n)*G;
  const capacity=await math.capacity(reserves,liabilities,supply,11000);
  const finalSupply=supply+capacity;
  if(capacity>0n){assert.equal(await math.backed(reserves,liabilities,finalSupply),true); assert.ok(finalSupply*10n**12n*11000n<=(reserves-liabilities)*10000n);}
  const expected=((reserves-liabilities)*10000n/11000n)/10n**12n;
  assert.equal(capacity,expected>supply?expected-supply:0n);
 }
});

test('deterministic transaction sequences preserve total supply across mint, transfer and allowance burn',async()=>{
 const wallets=[governance,user,pauser];
 const addresses=await Promise.all(wallets.map(wallet=>wallet.getAddress()));
 let seed=198281n;
 for(let i=0;i<120;i++){
  seed=(seed*1103515245n+12345n)%2147483648n;
  const fromIndex=Number(seed%3n);
  const toIndex=Number((seed/3n)%3n);
  const from=wallets[fromIndex];
  const amount=seed%1000n+1n;
  if(i%3===0){
   await sent(controller.mint(token.target,addresses[toIndex],amount));
  }else if(i%3===1){
   const balance=await token.balanceOf(addresses[fromIndex]);
   if(balance>=amount) await sent(token.connect(from).transfer(addresses[toIndex],amount));
  }else{
   const balance=await token.balanceOf(addresses[fromIndex]);
   if(balance>=amount){
    await sent(token.connect(from).approve(controller.target,amount));
    await sent(controller.burn(token.target,addresses[fromIndex],amount));
   }
  }
  const balances=await Promise.all(addresses.map(address=>token.balanceOf(address)));
  assert.equal(balances.reduce((total,balance)=>total+balance,0n),await token.totalSupply(),`supply invariant after operation ${i}`);
 }
});

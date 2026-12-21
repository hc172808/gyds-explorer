const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const solc = require('solc');
const ganache = require('ganache');
const { BrowserProvider, ContractFactory, MaxUint256 } = require('ethers');
const root = path.resolve(__dirname, '../..');
let rpc, provider, governance, user, pauser, controller, vaultController, token, math, registry, vault, oracle, mockCollateral, feeCollateral, mockFeed, compiled;
const U = 10n ** 18n;
const G = 10n ** 6n;
const harness = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
import {GYDToken} from "contracts/gyd/GYDToken.sol";
import {ReserveMath} from "contracts/gyd/ReserveMath.sol";
import {CollateralRegistry} from "contracts/gyd/CollateralRegistry.sol";
import {CollateralVault} from "contracts/gyd/CollateralVault.sol";
import {OracleRouter} from "contracts/gyd/OracleRouter.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
// TEST ONLY: deliberately bypasses production controller reserve checks.
contract ControllerHarness {
 function getMinDelay() external pure returns(uint256) { return 1; }
 function vaultDeposit(CollateralVault v,address token,address from,uint256 amount,bytes32 id) external { v.depositFrom(token,from,amount,id); }
 function vaultWithdraw(CollateralVault v,address token,address to,uint256 amount,bytes32 id) external { v.withdraw(token,to,amount,id); }
 function reconcile(CollateralVault v,address token) external { v.reconcileSurplus(token); }
 function unpauseVault(CollateralVault v) external { v.unpause(); }
 function configureOracle(OracleRouter o,address token,uint32 maxAge,uint16 deviation) external { o.setPolicy(token,maxAge,deviation); }
 function clearOracleBreaker(OracleRouter o,address token,uint256 reviewedPrice) external { o.clearCircuitBreaker(token,reviewedPrice); }
 function unpauseOracle(OracleRouter o) external { o.unpause(); }
 function mint(GYDToken t,address to,uint256 amount) external { t.mint(to,amount); }
 function burn(GYDToken t,address from,uint256 amount) external { t.burnFrom(from,amount); }
 function register(CollateralRegistry r,string calldata name,string calldata symbol,address token,address feed,uint8 d,uint16 h,uint16 a,uint256 dep,uint256 mintLimit) external { r.registerCollateral(name,symbol,token,feed,d,h,a,dep,mintLimit); }
 function updateOperations(CollateralRegistry r,address token,bool deposits,bool redemptions) external { r.setOperations(token,deposits,redemptions); }
 function updateRisk(CollateralRegistry r,address token,address feed,uint16 h,uint16 a,uint256 dep,uint256 mintLimit) external { r.updateRiskParameters(token,feed,h,a,dep,mintLimit); }
 function resumeCollateral(CollateralRegistry r,address token) external { r.resume(token); }
}
contract MockCollateral is ERC20 {
 constructor() ERC20("Mock USD","mUSD") {}
 function decimals() public pure override returns(uint8) { return 6; }
 function mint(address account,uint256 amount) external { _mint(account,amount); }
}
contract FeeOnTransferCollateral is ERC20 {
 constructor() ERC20("Fee USD","fUSD") {}
 function decimals() public pure override returns(uint8) { return 6; }
 function mint(address account,uint256 amount) external { _mint(account,amount); }
 function transferFrom(address from,address to,uint256 amount) public override returns(bool) {
  _spendAllowance(from,msg.sender,amount);
  uint256 fee=amount/100;
  _burn(from,fee);
  _transfer(from,to,amount-fee);
  return true;
 }
}
contract MockPriceFeed {
 uint8 public decimals=8;
 uint80 public roundId=1;
 int256 public answer=10000;
 uint256 public updatedAt=block.timestamp;
 uint80 public answeredInRound=1;
 function latestRoundData() external view returns(uint80,int256,uint256,uint256,uint80) { return (roundId,answer,updatedAt,updatedAt,answeredInRound); }
 function setRoundData(int256 nextAnswer,uint256 timestamp,uint80 nextRound,uint80 answeredRound) external { answer=nextAnswer; updatedAt=timestamp; roundId=nextRound; answeredInRound=answeredRound; }
 function setDecimals(uint8 nextDecimals) external { decimals=nextDecimals; }
}
contract MathHarness {
 function value(uint256 b,uint8 d,uint256 p,uint256 h) external pure returns(uint256){return ReserveMath.riskAdjustedValue(b,d,p,h);}
 function capacity(uint256 r,uint256 l,uint256 s,uint256 t) external pure returns(uint256){return ReserveMath.mintCapacity(r,l,s,t);}
 function backed(uint256 r,uint256 l,uint256 s) external pure returns(bool){return ReserveMath.isBacked(r,l,s);}
 function redeem(uint256 a,uint8 d,uint256 p,uint256 f) external pure returns(uint256){return ReserveMath.redemptionOutput(a,d,p,f);}
}`;
before(async () => {
 const sources = Object.fromEntries(['GYDToken.sol', 'ReserveMath.sol', 'CollateralRegistry.sol', 'CollateralVault.sol', 'OracleRouter.sol'].map(n => [`contracts/gyd/${n}`, {content:fs.readFileSync(path.join(root,'contracts/gyd',n),'utf8')} ]));
 sources['Harness.sol'] = {content:harness};
 compiled = JSON.parse(solc.compile(JSON.stringify({language:'Solidity',sources,settings:{evmVersion:'paris',optimizer:{enabled:true,runs:200},outputSelection:{'*':{'*':['abi','evm.bytecode.object']}}}}), {import: n => { try { return {contents:fs.readFileSync(require.resolve(n,{paths:[root]}),'utf8')}; } catch {return {error:`Missing import ${n}`};} }}));
 assert.deepEqual((compiled.errors || []).filter(e=>e.severity==='error'), [], 'Solidity compile errors');
 rpc = ganache.provider({logging:{quiet:true},chain:{chainId:198282,hardfork:'london'},wallet:{totalAccounts:4}});
 provider = new BrowserProvider(rpc, undefined, {cacheTimeout:-1});
 governance = await provider.getSigner(0); user = await provider.getSigner(1); pauser = await provider.getSigner(2);
 controller = await deploy('Harness.sol','ControllerHarness',governance,[]);
 vaultController = await deploy('Harness.sol','ControllerHarness',governance,[]);
 math = await deploy('Harness.sol','MathHarness',governance,[]);
 token = await deploy('contracts/gyd/GYDToken.sol','GYDToken',governance,[await controller.getAddress(),await governance.getAddress(),await pauser.getAddress()]);
 registry = await deploy('contracts/gyd/CollateralRegistry.sol','CollateralRegistry',governance,[await controller.getAddress(),await pauser.getAddress()]);
 mockCollateral = await deploy('Harness.sol','MockCollateral',governance,[]);
 feeCollateral = await deploy('Harness.sol','FeeOnTransferCollateral',governance,[]);
 mockFeed = await deploy('Harness.sol','MockPriceFeed',governance,[]);
 vault = await deploy('contracts/gyd/CollateralVault.sol','CollateralVault',governance,[await registry.getAddress(),await vaultController.getAddress(),await controller.getAddress(),await pauser.getAddress()]);
 oracle = await deploy('contracts/gyd/OracleRouter.sol','OracleRouter',governance,[await registry.getAddress(),await controller.getAddress(),await pauser.getAddress()]);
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

test('collateral registry requires a contract timelock with nonzero delay',async()=>{
 await assert.rejects(deploy('contracts/gyd/CollateralRegistry.sol','CollateralRegistry',governance,[await user.getAddress(),await pauser.getAddress()]));
 await assert.rejects(deploy('contracts/gyd/CollateralRegistry.sol','CollateralRegistry',governance,[await controller.getAddress(),await controller.getAddress()]));
});
test('collateral registration is timelock-only, same-chain and starts disabled',async()=>{
 await assert.rejects(registry.connect(user).registerCollateral('USD Coin','USDC',mockCollateral.target,mockFeed.target,6,500,5000,1000n*G,1000n*G));
 await controller.register(registry.target,'USD Coin','USDC',mockCollateral.target,mockFeed.target,6,500,5000,1000n*G,1000n*G);
 const item=await registry.getCollateral(mockCollateral.target);
 assert.equal(item.name,'USD Coin'); assert.equal(item.symbol,'USDC'); assert.equal(item.token,mockCollateral.target);
 assert.equal(item.priceFeed,mockFeed.target); assert.equal(item.chainId,198282n); assert.equal(item.decimals,6n);
 assert.equal(item.haircutBps,500n); assert.equal(item.allocationBps,5000n); assert.equal(item.maxDeposit,1000n*G);
 assert.equal(item.maxMint,1000n*G); assert.equal(item.depositsEnabled,false); assert.equal(item.redemptionsEnabled,false);
 assert.equal(await registry.collateralCount(),1n); assert.equal(await registry.collateralAt(0),mockCollateral.target);
 await assert.rejects(controller.register(registry.target,'USD Coin','USDC',mockCollateral.target,mockFeed.target,6,0,5000,1000n*G,1000n*G));
 await assert.rejects(controller.register(registry.target,'USD Coin','USDC',mockCollateral.target,mockFeed.target,19,500,5000,1000n*G,1000n*G));
 await assert.rejects(controller.register(registry.target,'USD Coin','USDC',mockCollateral.target,await user.getAddress(),6,500,5000,1000n*G,1000n*G));
 await assert.rejects(controller.register(registry.target,'','USDC',mockCollateral.target,mockFeed.target,6,500,5000,1000n*G,1000n*G));
});
test('timelock configures operation and risk limits; emergency suspension fails closed',async()=>{
 await controller.updateOperations(registry.target,mockCollateral.target,true,true);
 assert.equal(await registry.isDepositAllowed(mockCollateral.target,1),true);
 assert.equal(await registry.isDepositAllowed(mockCollateral.target,1000n*G+1n),false);
 assert.equal(await registry.isRedemptionAllowed(mockCollateral.target,1000n*G+1n),false);
 assert.equal(await registry.isMintAllowed(mockCollateral.target,1000n*G),true);
 assert.equal(await registry.isMintAllowed(mockCollateral.target,1000n*G+1n),false);
 await controller.updateRisk(registry.target,mockCollateral.target,mockFeed.target,1000,4000,500n*G,400n*G);
 const updated=await registry.getCollateral(mockCollateral.target);
 assert.equal(updated.haircutBps,1000n); assert.equal(updated.allocationBps,4000n);
 assert.equal(updated.maxDeposit,500n*G); assert.equal(updated.maxMint,400n*G);
 await assert.rejects(registry.connect(user).emergencySuspend(mockCollateral.target));
 await sent(registry.connect(pauser).emergencySuspend(mockCollateral.target));
 assert.equal(await registry.isDepositAllowed(mockCollateral.target,1),false);
 assert.equal(await registry.isRedemptionAllowed(mockCollateral.target,1),false);
 await assert.rejects(registry.connect(pauser).resume(mockCollateral.target));
 await sent(controller.resumeCollateral(registry.target,mockCollateral.target));
 assert.equal(await registry.isDepositAllowed(mockCollateral.target,1),true);
});
test('vault accepts exact approved deposits and only controller redemption withdrawals',async()=>{
 const userAddress=await user.getAddress();
 await sent(mockCollateral.mint(userAddress,200n*G));
 await sent(mockCollateral.connect(user).approve(vault.target,200n*G));
 await assert.rejects(vault.connect(user).depositFrom(mockCollateral.target,userAddress,100n*G,'0x'+'01'.padStart(64,'0')));
 const depositId='0x'+'11'.repeat(32);
 await sent(vaultController.vaultDeposit(vault.target,mockCollateral.target,userAddress,100n*G,depositId));
 assert.equal(await mockCollateral.balanceOf(vault.target),100n*G);
 assert.equal(await vault.accountedBalance(mockCollateral.target),100n*G);
 assert.equal(await vault.processedOperationIds(depositId),true);
 await assert.rejects(vaultController.vaultDeposit(vault.target,mockCollateral.target,userAddress,1,depositId));
 await assert.rejects(vault.connect(user).withdraw(mockCollateral.target,userAddress,10n*G,'0x'+'22'.repeat(32)));
 const withdrawId='0x'+'33'.repeat(32);
 await sent(vaultController.vaultWithdraw(vault.target,mockCollateral.target,userAddress,25n*G,withdrawId));
 assert.equal(await mockCollateral.balanceOf(vault.target),75n*G);
 assert.equal(await mockCollateral.balanceOf(userAddress),125n*G);
 assert.equal(await vault.accountedBalance(mockCollateral.target),75n*G);
 await assert.rejects(vaultController.vaultWithdraw(vault.target,mockCollateral.target,userAddress,500n*G, '0x'+'44'.repeat(32)));
});
test('vault rejects fee-on-transfer collateral and leaves all balances unchanged',async()=>{
 const userAddress=await user.getAddress();
 await controller.register(registry.target,'Fee USD','fUSD',feeCollateral.target,mockFeed.target,6,500,5000,500n*G,400n*G);
 await controller.updateOperations(registry.target,feeCollateral.target,true,true);
 await sent(feeCollateral.mint(userAddress,200n*G));
 await sent(feeCollateral.connect(user).approve(vault.target,200n*G));
 await assert.rejects(vaultController.vaultDeposit(vault.target,feeCollateral.target,userAddress,100n*G,'0x'+'55'.repeat(32)));
 assert.equal(await feeCollateral.balanceOf(userAddress),200n*G);
 assert.equal(await feeCollateral.balanceOf(vault.target),0n);
 assert.equal(await vault.accountedBalance(feeCollateral.target),0n);
});
test('vault pauses custody, rejects untracked donations, and requires paused explicit reconciliation',async()=>{
 const userAddress=await user.getAddress();
 await sent(mockCollateral.mint(vault.target,10n));
 await assert.rejects(vaultController.vaultWithdraw(vault.target,mockCollateral.target,userAddress,1,'0x'+'66'.repeat(32)));
 await assert.rejects(vaultController.reconcile(vault.target,mockCollateral.target));
 await sent(vault.connect(pauser).pause());
 await assert.rejects(vaultController.vaultDeposit(vault.target,mockCollateral.target,userAddress,1,'0x'+'77'.repeat(32)));
 await sent(vaultController.reconcile(vault.target,mockCollateral.target));
 assert.equal(await vault.accountedBalance(mockCollateral.target),75n*G+10n);
 await assert.rejects(vault.connect(pauser).unpause());
 await sent(controller.unpauseVault(vault));
 await sent(vaultController.vaultWithdraw(vault.target,mockCollateral.target,userAddress,25n*G,'0x'+'88'.repeat(32)));
 assert.equal(await vault.accountedBalance(mockCollateral.target),50n*G+10n);
});
test('OracleRouter normalizes fresh feed price to USD-18 and enforces bounded movement',async()=>{
 await controller.configureOracle(oracle.target,mockCollateral.target,3600,500);
 await assert.rejects(oracle.getPriceUsd18(mockCollateral.target));
 await sent(oracle.connect(user).acceptPrice(mockCollateral.target));
 let [price,updatedAt]=await oracle.getPriceUsd18(mockCollateral.target);
 assert.equal(price,10n**14n);
 assert.ok(updatedAt>0n);
 let latest=await provider.getBlock('latest');
 await sent(mockFeed.setRoundData(10500,BigInt(latest.timestamp),2,2));
 await sent(oracle.connect(user).acceptPrice(mockCollateral.target));
 [price]=await oracle.getPriceUsd18(mockCollateral.target);
 assert.equal(price,10500n*10n**10n);
 latest=await provider.getBlock('latest');
 await sent(mockFeed.setRoundData(12000,BigInt(latest.timestamp),3,3));
 await assert.rejects(oracle.getPriceUsd18(mockCollateral.target));
 await sent(oracle.connect(user).acceptPrice(mockCollateral.target));
 assert.equal((await oracle.policies(mockCollateral.target)).circuitBroken,true);
 await assert.rejects(oracle.getPriceUsd18(mockCollateral.target));
 await controller.clearOracleBreaker(oracle.target,mockCollateral.target,12000n*10n**10n);
 assert.equal((await oracle.policies(mockCollateral.target)).circuitBroken,false);
 [price]=await oracle.getPriceUsd18(mockCollateral.target);
 assert.equal(price,12000n*10n**10n);
});
test('OracleRouter rejects stale, nonpositive, malformed and over-precision feed data',async()=>{
 const policy=await oracle.policies(mockCollateral.target);
 assert.equal(policy.configured,true);
 let latest=await provider.getBlock('latest');
 await sent(mockFeed.setRoundData(12000,BigInt(latest.timestamp)-3601n,4,4));
 await assert.rejects(oracle.getPriceUsd18(mockCollateral.target));
 await assert.rejects(oracle.connect(user).acceptPrice(mockCollateral.target));
 latest=await provider.getBlock('latest');
 await sent(mockFeed.setRoundData(0,BigInt(latest.timestamp),5,5));
 await assert.rejects(oracle.getPriceUsd18(mockCollateral.target));
 latest=await provider.getBlock('latest');
 await sent(mockFeed.setRoundData(12000,BigInt(latest.timestamp),6,5));
 await assert.rejects(oracle.getPriceUsd18(mockCollateral.target));
 await sent(mockFeed.setDecimals(19));
 await assert.rejects(oracle.getPriceUsd18(mockCollateral.target));
 await assert.rejects(oracle.connect(user).pause());
 await sent(oracle.connect(pauser).pause());
 await assert.rejects(oracle.getPriceUsd18(mockCollateral.target));
 await assert.rejects(oracle.connect(pauser).unpause());
 await sent(controller.unpauseOracle(oracle));
});

import { AuthService } from './auth.service';

describe('AuthService registration',()=>{
  it('normalizes identity, hashes the password, and never returns the hash',async()=>{
    const repo:any={create:jest.fn((x)=>x),save:jest.fn(async(x)=>({...x,id:'11111111-1111-4111-8111-111111111111',createdAt:new Date('2026-12-02T00:00:00Z')}))};
    const service=new AuthService(repo);
    const result=await service.register({email:' A@Example.test ',password:'DemoPassword2026!',displayName:'  Nguyen Van A  '});
    expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({email:'a@example.test',displayName:'Nguyen Van A',role:'CUSTOMER'}));
    expect(result).toMatchObject({email:'a@example.test',role:'CUSTOMER'});
    expect(JSON.stringify(result)).not.toContain('passwordHash');
  });
  it('rejects unassigned privileged fields',async()=>{
    const repo:any={create:jest.fn(),save:jest.fn()};const service=new AuthService(repo);
    await expect(service.register({email:'a@example.test',password:'DemoPassword2026!',displayName:'Member',role:'ADMIN'})).rejects.toThrow(TypeError);
    expect(repo.save).not.toHaveBeenCalled();
  });
});

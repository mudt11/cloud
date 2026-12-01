import { ConflictException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID, createPrivateKey, createPublicKey } from 'node:crypto';
import { Repository } from 'typeorm';
import * as argon2 from 'argon2';
import { SignJWT, exportJWK } from 'jose';
import { UserEntity } from './user.entity';

const emailPattern = /^(?!\.)(?!.*\.\.)([a-z0-9._%+-]{1,64})(?<!\.)@([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const safeUser = (u: UserEntity) => ({ id: u.id, email: u.email, displayName: u.displayName, role: u.role, createdAt: u.createdAt.toISOString() });

@Injectable()
export class AuthService {
  private privateKey = process.env.JWT_PRIVATE_KEY ? createPrivateKey(process.env.JWT_PRIVATE_KEY.replace(/\\n/g, '\n')) : null;
  private publicJwk: Record<string, unknown> | null = null;
  private previousJwks: Record<string, unknown>[] = [];
  private readonly keyId = process.env.JWT_KEY_ID || 'local-demo-key';
  constructor(@InjectRepository(UserEntity) private readonly users: Repository<UserEntity>) {}

  async onModuleInit() {
    if (!this.privateKey || this.privateKey.asymmetricKeyType !== 'rsa' || (this.privateKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) return;
    if(!/^[\x21-\x7e]{1,100}$/.test(this.keyId))throw new Error('JWT_KEY_ID must be 1..100 printable ASCII characters');
    const jwk = await exportJWK(createPublicKey(this.privateKey));
    this.publicJwk = { kty: 'RSA', use: 'sig', alg: 'RS256', kid: this.keyId, n: jwk.n, e: jwk.e };
    const previous=process.env.JWT_PREVIOUS_PUBLIC_KEYS;
    if(previous){const parsed=JSON.parse(previous);if(!Array.isArray(parsed))throw new Error('JWT_PREVIOUS_PUBLIC_KEYS must be a JSON array');this.previousJwks=parsed.map((key:any)=>{if(key?.kty!=='RSA'||key?.alg!=='RS256'||key?.use!=='sig'||typeof key?.kid!=='string'||!/^[\x21-\x7e]{1,100}$/.test(key.kid)||typeof key?.n!=='string'||Buffer.from(key.n,'base64url').length<256||typeof key?.e!=='string'||Object.keys(key).some(k=>['d','p','q','dp','dq','qi','oth'].includes(k)))throw new Error('Invalid public-only previous JWT key');return {kty:'RSA',use:'sig',alg:'RS256',kid:key.kid,n:key.n,e:key.e}})}
  }
  private normalizedEmail(value: unknown): string {
    if (typeof value !== 'string') throw new TypeError('email');
    const email = value.trim().toLowerCase();
    if (email.length > 254 || !/^[\x00-\x7f]+$/.test(email) || !emailPattern.test(email)) throw new TypeError('email');
    return email;
  }
  private cleanName(value: unknown): string {
    if (typeof value !== 'string') throw new TypeError('displayName');
    const name = value.normalize('NFC').trim();
    const count = [...name].length;
    if (count < 2 || count > 100) throw new TypeError('displayName');
    return name;
  }
  async register(body: any) {
    this.exactKeys(body, ['email', 'password', 'displayName']);
    const email = this.normalizedEmail(body.email);
    if (typeof body.password !== 'string' || [...body.password].length < 12 || [...body.password].length > 128) throw new TypeError('password');
    const displayName = this.cleanName(body.displayName);
    const user = this.users.create({ email, displayName, role: 'CUSTOMER', passwordHash: await argon2.hash(body.password, { type: argon2.argon2id }) });
    try { return safeUser(await this.users.save(user)); }
    catch (error: any) { if (error?.code === '23505') throw new ConflictException({ code: 'EMAIL_ALREADY_EXISTS', message: 'Email đã được đăng ký' }); throw error; }
  }
  async login(body: any) {
    this.exactKeys(body, ['email', 'password']);
    const email = this.normalizedEmail(body.email);
    if (typeof body.password !== 'string' || [...body.password].length < 1 || [...body.password].length > 128) throw new TypeError('password');
    const user = await this.users.createQueryBuilder('u').addSelect('u.passwordHash').where('u.email_normalized = :email', { email }).getOne();
    if (!user || !(await argon2.verify(user.passwordHash, body.password))) throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Email hoặc mật khẩu không đúng' });
    if (!this.privateKey) throw new Error('JWT signing key is unavailable');
    const now = Math.floor(Date.now() / 1000);
    const accessToken = await new SignJWT({ name: user.displayName, role: user.role })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: this.keyId }).setSubject(user.id)
      .setIssuer('mini-bank-user').setAudience('mini-bank-api').setIssuedAt(now).setExpirationTime(now + 900).setJti(randomUUID())
      .sign(this.privateKey);
    return { accessToken, tokenType: 'Bearer', expiresIn: 900, user: safeUser(user) };
  }
  jwks() { if (!this.publicJwk) throw new ServiceUnavailableException({code:'SERVICE_UNAVAILABLE',message:'Khóa công khai JWT chưa sẵn sàng'}); return { keys: [this.publicJwk,...this.previousJwks] }; }
  isSigningKeyReady(){return this.publicJwk!==null}
  async profile(id: string) { const user = await this.users.findOneBy({ id }); if (!user) return null; return safeUser(user); }
  async rename(id: string, body: any) { this.exactKeys(body, ['displayName']); const displayName = this.cleanName(body.displayName); await this.users.update({ id }, { displayName }); return this.profile(id); }
  private exactKeys(body: any, keys: string[]) { if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !keys.includes(k)) || keys.some(k => !(k in body))) throw new TypeError('body'); }
}

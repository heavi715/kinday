import { SharedRecord } from '../../publication-ui';

export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <>
    <header><div className="bar"><a href="/" className="logo">宜夸 <span>KINDAY</span></a>
      <nav aria-label="主导航"><a href="/?tab=square">祝福广场</a></nav>
    </div></header>
    <main><SharedRecord key={token} token={token}/></main>
    <footer>宜夸 <span>·</span> A little kindness, every day.</footer>
  </>;
}

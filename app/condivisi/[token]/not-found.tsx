import styles from './shared-file.module.css';

export default function SharedFileNotFound() {
  return <main className={styles.page}>
    <section className={`panel ${styles.card}`}>
      <p className={styles.brand}>Imprelio</p>
      <h1>Link non disponibile</h1>
      <p>Chiedi a chi ha condiviso il documento di inviarti un nuovo link.</p>
    </section>
  </main>;
}

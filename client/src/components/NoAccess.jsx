// Shown in place of a section the signed-in user isn't allowed to view
// (see lib/permissions.js), inside the app shell so the menu stays as the
// way to the sections they can open.
export default function NoAccess({ section }) {
  return (
    <div className="dashboard refined-dashboard">
      <section className="not-found" aria-labelledby="no-access-title">
        <h1 id="no-access-title" className="page-title">
          {section ? `You can’t view ${section}` : 'You can’t view this section'}
        </h1>
        <p className="page-lede">
          Your account doesn’t have permission to see this yet. An admin can turn it on for you on
          the Users page. Everything you can open is in the menu.
        </p>
      </section>
    </div>
  );
}

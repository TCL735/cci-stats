import { isRouteErrorResponse, Link, useRouteError } from "react-router";

export function RouteError() {
  const error = useRouteError();
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  if (!notFound) console.error(error);

  return (
    <section className="py-12">
      <title>{notFound ? "Not found · CCI.Vegas" : "Error · CCI.Vegas"}</title>
      <h1 className="text-2xl font-bold text-gold">
        {notFound ? "Nothing to see here" : "Something went wrong"}
      </h1>
      <p className="mt-2">
        {notFound
          ? "That page doesn't exist, or it isn't public."
          : "We couldn't load this page. Please try again in a moment."}
      </p>
      <Link to="/" className="mt-4 inline-block text-gold hover:text-white">
        ← Back to the trackers
      </Link>
    </section>
  );
}

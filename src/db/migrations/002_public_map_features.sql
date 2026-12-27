-- OpenStreetMap building footprints and public places are context layers. They
-- are not cadastral parcels and carry no ownership or title assertions.
CREATE TABLE public_map_features (
  source_id        text PRIMARY KEY,
  source           text NOT NULL,
  name             text,
  feature_type     text NOT NULL,
  tags             jsonb NOT NULL DEFAULT '{}'::jsonb,
  geometry         geometry(Geometry, 4326) NOT NULL,
  source_url       text NOT NULL,
  source_updated_at timestamptz,
  imported_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX public_map_features_geometry_idx ON public_map_features USING gist (geometry);
CREATE INDEX public_map_features_type_idx ON public_map_features (feature_type);

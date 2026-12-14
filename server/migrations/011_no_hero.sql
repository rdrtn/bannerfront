-- Template sem imagem de chamada: o pacote (divulgação) ou o template avulso declara que não usa a imagem principal.
ALTER TABLE template_packs ADD COLUMN no_hero boolean NOT NULL DEFAULT false;
-- Vale só para template avulso (nos pacotes vale o do próprio pacote).
ALTER TABLE projects ADD COLUMN no_hero boolean NOT NULL DEFAULT false;

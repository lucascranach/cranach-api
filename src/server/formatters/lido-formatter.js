/* eslint-disable class-methods-use-this */
const { create } = require('xmlbuilder2');
const BaseFormatter = require('./base-formatter');
const translations = require('../translations');
const {
  getPersonGND,
  getRepositoryID,
  getEventDataByRoleType,
  getMaterialsTechData,
  getObjectWorkTypeURI,
  getClassificationURI,
} = require('../mappings/authority-files');
const { logUnknownSource, logKnownSource } = require('../utils/unknownSourcesLogger');

/**
 * LIDO XML formatter for cultural heritage objects
 * Implements LIDO 1.0 (Lightweight Information Describing Objects)
 */
class LidoFormatter extends BaseFormatter {
  /**
   * Format a single item as LIDO XML
   * @param {Object} data - The aggregated data
   * @param {Object} language - Language code (e.g., 'de', 'en')
   * @returns {string} LIDO XML string
   */
  formatSingleItem(data, language = 'de', options = {}) {
    // New consistent structure: results is always array of {language, data}
    if (Array.isArray(data.results) && data.results.length > 0 && data.results[0].language) {
      return this.buildLidoXmlMultilingual(data.results, language, options);
    }
    // Fallback for unexpected structure
    throw new Error('Invalid data structure for LIDO formatter');
  }

  /**
   * Format multiple items as LIDO XML (not yet implemented)
   * @param {Object} dataParam - The aggregated data with items array
   * @param {Object} languageParam - Language code (e.g., 'de', 'en')
   * @returns {string} LIDO XML string
   */
  // eslint-disable-next-line no-unused-vars
  formatItems(dataParam, languageParam) {
    // TODO: Implement for multiple items
    throw new Error('LIDO format for multiple items not yet implemented');
  }

  /**
   * Build LIDO 1.0 XML structure with multilingual data
   * @param {Array} resultsArray - Array of {language, data} objects
   * @param {string} primaryLanguage - Primary language code (e.g., 'de', 'en')
   * @returns {string} LIDO XML string
   */
  buildLidoXmlMultilingual(resultsArray, primaryLanguage = 'de', options = {}) {
    const { imageMetadataMap = {} } = options;

    // Extract data for each language
    const languageData = {};
    resultsArray.forEach((item) => {
      languageData[item.language] = item.data;
    });

    // Drawings are treated differently in several places below: they get no parent
    // classification, keep their inscription transcriptions and their detailed medium
    // description, allow longer descriptions and have no related work set. Only the
    // German classification is evaluated, since that is the language the source data
    // classifies in.
    const isDrawing = languageData.de.classification === 'Zeichnung';

    // Use primary language data for main structure
    const primaryData = languageData[primaryLanguage] || resultsArray[0].data;
    const inventoryNumber = primaryData.inventory_number ? primaryData.inventory_number : '';

    this.assertIsExportable(languageData, isDrawing, inventoryNumber);

    // Build dynamic source URL
    const domain = 'https://lucascranach.org';
    const baseUrl = process.env.LIDO_BASE_URL || 'https://lucascranach.org/';
    const sourceUrl = `${baseUrl}/${primaryLanguage}/${inventoryNumber}`;

    // =============================================================================
    // LIDO XML STRUCTURE
    // =============================================================================
    //
    // lido:lido (Root element)
    // │
    // ├─ lido:lidoRecID
    // ├─ lido:objectPublishedID
    // │
    // ├─ lido:descriptiveMetadata (Descriptive metadata)
    // │  │
    // │  ├─ lido:objectClassificationWrap
    // │  │  ├─ lido:objectWorkTypeWrap (Work type: engraving, drawing, etc.)
    // │  │  └─ lido:classificationWrap (Category: drawing, print)
    // │  │
    // │  ├─ lido:objectIdentificationWrap
    // │  │  ├─ lido:titleWrap (Title)
    // │  │  ├─ lido:inscriptionsWrap
    // │  │  │  ├─ lido:inscriptions (Signatures)
    // │  │  │  └─ lido:inscriptions (Markings)
    // │  │  ├─ lido:repositoryWrap
    // │  │  │  ├─ lido:displayRepository (Institution with location)
    // │  │  │  ├─ lido:repositoryName (Institution with GND)
    // │  │  │  ├─ lido:workID (Object identifier)
    // │  │  │  └─ lido:repositoryLocation (Geographic location)
    // │  │  ├─ lido:objectDescriptionWrap
    // │  │  │  ├─ lido:objectDescriptionSet (General description)
    // │  │  │  ├─ lido:objectDescriptionSet (Footnotes, lido:type="Anmerkung")
    // │  │  │  ├─ lido:objectDescriptionSet (Sources, lido:type="Quellen")
    // │  │  │  ├─ lido:objectDescriptionSet (Provenance)
    // │  │  │  └─ lido:objectDescriptionSet (Additional text information)
    // │  │  ├─ lido:objectMeasurementsWrap
    // │  │  │  └─ lido:objectMeasurementsSet (per dimension pair)
    // │  │  └─ lido:objectMaterialsTechWrap (Material and technique)
    // │  │
    // │  ├─ lido:eventWrap (Events)
    // │  │  └─ lido:eventSet
    // │  │     └─ lido:event (per role type: ARTIST, PRINTER, PRINTMAKER, etc.)
    // │  │        ├─ lido:eventType
    // │  │        ├─ lido:eventActor (Involved persons)
    // │  │        └─ lido:eventDate (Dating)
    // │  │
    // │  └─ lido:objectRelationWrap (Relations to other works)
    // │     └─ lido:relatedWorksWrap
    // │        └─ lido:relatedWorkSet
    // │           ├─ lido:relatedWork
    // │           │  └─ lido:object
    // │           │     ├─ lido:objectID (GND URI)
    // │           │     ├─ lido:objectID (Bartsch catalog number)
    // │           │     └─ lido:objectID (Referenced inventory number)
    // │           └─ lido:relatedWorkRelType (Relationship type)
    // │
    // └─ lido:administrativeMetadata (Administrative metadata)
    //    └─ lido:recordWrap
    //       ├─ lido:recordID
    //       ├─ lido:recordType
    //       └─ lido:recordSource
    //
    // =============================================================================

    const root = create({ version: '1.0', encoding: 'UTF-8' });

    const lido = root.ele('lido:lido', {
      'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance',
      'xmlns:lido': 'http://www.lido-schema.org',
      'xmlns:owl': 'http://www.w3.org/2002/07/owl#',
      'xmlns:rdf': 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
      'xmlns:gml': 'http://www.opengis.net/gml',
      'xmlns:doc': 'http://www.mda.org.uk/spectrumXML/Documentation',
      'xmlns:sch': 'http://purl.oclc.org/dsdl/schematron',
      'xmlns:skos': 'http://www.w3.org/2004/02/skos/core#',
      'xmlns:tei': 'http://www.tei-c.org/ns/1.0',
      'xmlns:xlink': 'http://www.w3.org/1999/xlink',
      'xmlns:smil20lang': 'http://www.w3.org/2001/SMIL20/Language',
      'xsi:schemaLocation': 'http://www.lido-schema.org https://www.lido-schema.org/schema/v1.1/lido-v1.1.xsd',
    });

    const repositoryData = getRepositoryID(languageData.de.repository);
    // Use the corrected mapping value for the LIDO output instead of the raw
    // EXIF repository name (which may contain inconsistencies or errors).
    // When the mapping has no curated name, fall back to the EXIF value.
    const repositoryDisplayNameDe = repositoryData.displayNameDe || languageData.de.repository;
    const repositoryDisplayNameEn = repositoryData.displayNameEn || languageData.en.repository;
    const isLost = inventoryNumber.includes('-Lost');

    // ── lido:lidoRecID ──
    lido.ele('lido:lidoRecID', {
      'lido:type': 'http://terminology.lido-schema.org/lido00100',
      'lido:source': 'https://d-nb.info/gnd/1073160734',
    }).txt(`gnd1073160734/lido/${inventoryNumber}`);

    const publishedIDSource = isLost && languageData.de.owner
      ? getRepositoryID(languageData.de.owner)
      : repositoryData;
    const publishedIDValue = publishedIDSource.gnd || publishedIDSource.isil || 'unbekannt';
    const publishedIDType = publishedIDSource.gnd ? 'gnd' : 'isil';
    lido.ele('lido:objectPublishedID', {
      'lido:type': 'http://terminology.lido-schema.org/lido00100',
      'lido:source': 'https://d-nb.info/gnd/1073160734',
    // Normdatei::Organisation.::Inventarnummer​
    }).txt(`${publishedIDType}::${publishedIDValue}::${inventoryNumber.split('_').slice(2).join('_')}`);

    // ╔═══════════════════════════════════════════════════════════════════════════╗
    // ║  lido:descriptiveMetadata                                                 ║
    // ╚═══════════════════════════════════════════════════════════════════════════╝
    const descriptiveMetadata = lido.ele('lido:descriptiveMetadata', { 'xml:lang': primaryLanguage });

    // ┌─ lido:objectClassificationWrap ────────────────────────────────────────┐
    const objectClassificationWrap = descriptiveMetadata.ele('lido:objectClassificationWrap');
    //   ├─ lido:objectWorkTypeWrap (Work type)
    const objectWorkTypeWrap = objectClassificationWrap.ele('lido:objectWorkTypeWrap');
    const objectWorkType = objectWorkTypeWrap.ele('lido:objectWorkType',
      { 'lido:type': 'http://terminology.lido-schema.org/lido00789' });

    objectWorkType.ele('lido:conceptID', {
      'lido:type': 'http://terminology.lido-schema.org/lido00099',
    }).txt(getObjectWorkTypeURI(primaryData.objectworktype_id));

    if (languageData.de.objectworktype_value) {
      objectWorkType.ele('lido:term', {
        'xml:lang': 'de',
      }).txt(languageData.de.objectworktype_value);
    }

    if (languageData.en.objectworktype_value) {
      objectWorkType.ele('lido:term', {
        'xml:lang': 'en',
      }).txt(languageData.en.objectworktype_value);
    }

    //   └─ lido:classificationWrap (parent category, skip for drawings)
    if (!isDrawing) {
      objectClassificationWrap.ele('lido:classificationWrap')
        .ele('lido:classification', {
          'lido:type': 'http://terminology.lido-schema.org/lido00853',
        })
        .ele('lido:conceptID', {
          'lido:type': 'http://terminology.lido-schema.org/lido00099',
        }).txt(getClassificationURI(languageData.de.classification))
        .up()
        .ele('lido:term', {
          'xml:lang': 'de',
        })
        .txt(languageData.de.classification)
        .up()
        .ele('lido:term', {
          'xml:lang': 'en',
        })
        .txt(languageData.en.classification);
    }
    // └─ lido:objectClassificationWrap──────────────────────────────────┘

    // ┌─ lido:objectIdentificationWrap ────────────────────────────────────────┐
    const objectIdentificationWrap = descriptiveMetadata.ele('lido:objectIdentificationWrap');

    //   ├─ lido:titleWrap
    const titleWrap = objectIdentificationWrap.ele('lido:titleWrap');
    const titleSet = titleWrap.ele('lido:titleSet', {
      'lido:type': 'http://vocab.getty.edu/aat/300417200',
    });

    if (languageData.de.title) {
      titleSet.ele('lido:appellationValue', {
        'lido:pref': 'http://terminology.lido-schema.org/lido00169',
        'xml:lang': 'de',
      }).txt(languageData.de.title);
    }

    if (languageData.en.title) {
      titleSet.ele('lido:appellationValue', {
        'lido:pref': 'http://terminology.lido-schema.org/lido00169',
        'xml:lang': 'en',
      }).txt(languageData.en.title);
    }
    //   └─ End: lido:titleWrap

    //   ├─ lido:inscriptionsWrap
    const inscriptionsWrap = objectIdentificationWrap.ele('lido:inscriptionsWrap');
    //   │  ├─ lido:inscriptions (Signatures)
    inscriptionsWrap.ele('lido:inscriptions', {
      'lido:type': 'http://vocab.getty.edu/aat/300028705',
    })
      .ele('lido:inscriptionDescription')
      .ele('lido:descriptiveNoteValue', {
        'xml:lang': 'de',
      }).txt(this.removeCdaTag(languageData.de.signature))
      .up()
      .ele('lido:descriptiveNoteValue', {
        'xml:lang': 'en',
      })
      .txt(this.removeCdaTag(languageData.en.signature));
    //   │  └─ End: lido:inscriptions (Signatures)

    // Inscription transcriptions are only kept for drawings. For prints
    // (Druckgrafik) they are derived from the WNDs and should be omitted here.
    if (isDrawing) {
      const inscriptionTranscriptionDe = this.extractInscriptionsFromEdition(
        languageData.de.condition, languageData.de.inscription,
      );
      const inscriptionTranscriptionEn = this.extractInscriptionsFromEdition(
        languageData.en.condition, languageData.en.inscription,
      );

      if (inscriptionTranscriptionDe || inscriptionTranscriptionEn) {
        const inscriptionTranscription = inscriptionsWrap.ele('lido:inscriptions', {
          'lido:type': 'http://vocab.getty.edu/aat/300028702',
        });

        if (inscriptionTranscriptionDe) {
          inscriptionTranscription.ele('lido:inscriptionTranscription', {
            'xml:lang': 'de',
          }).txt(inscriptionTranscriptionDe);
        }

        if (inscriptionTranscriptionEn) {
          inscriptionTranscription.ele('lido:inscriptionTranscription', {
            'xml:lang': 'en',
          }).txt(inscriptionTranscriptionEn);
        }
      }
    }
    //   │  └─ End: lido:inscriptionTranscription

    //   │  ├─ lido:inscriptions (Markings - one element per collector's mark)    
    const markingsEntries = this.parseMarkingsEntries(
      languageData.de.markings,
      languageData.en.markings,
    );

    markingsEntries.forEach((entry) => {
      const inscriptionDescription = inscriptionsWrap.ele('lido:inscriptions', {
        'lido:type': 'http://vocab.getty.edu/aat/300028760',
      }).ele('lido:inscriptionDescription');

      if (entry.url) {
        inscriptionDescription.ele('lido:descriptiveNoteID', {
          'lido:type': 'http://terminology.lido-schema.org/lido00099',
        }).txt(entry.url);
      }

      if (entry.textDe) {
        inscriptionDescription.ele('lido:descriptiveNoteValue', {
          'xml:lang': 'de',
        }).txt(entry.textDe);
      }

      if (entry.textEn) {
        inscriptionDescription.ele('lido:descriptiveNoteValue', {
          'xml:lang': 'en',
        }).txt(entry.textEn);
      }

      if (entry.citation) {
        inscriptionDescription.ele('lido:sourceDescriptiveNote').txt(entry.citation);
      }
    });
    //   │  └─ End: lido:inscriptions (Markings)
    //   └─ End: lido:inscriptionsWrap

    //   ├─ lido:repositoryWrap
    const repositoryWrap = objectIdentificationWrap.ele('lido:repositoryWrap');

    const repositorySet = repositoryWrap.ele('lido:repositorySet', {
      'lido:type': 'http://terminology.lido-schema.org/lido01017',
    });
    //   │  ├─ lido:displayRepository (Human-readable: "Institution (Location)")
    if (languageData.de.location && languageData.de.location.term) {
      repositorySet.ele('lido:displayRepository', {
        'xml:lang': 'de',
      }).txt(languageData.de.repository
        ? `${repositoryDisplayNameDe} (${languageData.de.location.term})`
        : languageData.de.location.term);

      repositorySet.ele('lido:displayRepository', {
        'xml:lang': 'en',
      }).txt(languageData.en.repository
        ? `${repositoryDisplayNameEn} (${languageData.de.location.term})`
        : languageData.de.location.term);
    }
    //   │  └─ End: lido:displayRepository

    //   │  ├─ lido:repositoryName (Institution with GND identifier)
    const repositoryName = repositorySet.ele('lido:repositoryName');

    if (!isLost) {
      repositoryName.ele('lido:legalBodyID', {
        'lido:type': 'http://terminology.lido-schema.org/lido00099',
      }).txt(repositoryData.repositoryID);
    }

    repositoryName.ele('lido:legalBodyName')
      .ele('lido:appellationValue', {
        'lido:pref': 'http://terminology.lido-schema.org/lido00169',
        'xml:lang': 'de',
      })
      .txt(repositoryDisplayNameDe)
      .up()
      .ele('lido:appellationValue', {
        'lido:pref': 'http://terminology.lido-schema.org/lido00169',
        'xml:lang': 'en',
      })
      .txt(repositoryDisplayNameEn);
    //   │  └─ End: lido:repositoryName

    //   │  ├─ lido:workID (Object identifier within repository)
    const lostArtUrl = isLost
      ? this.extractLostArtUrlFromProvenance(languageData.de.provenance)
      : '';

    if (!isLost || lostArtUrl) {
      const repositoryWorkIdType = isLost
        ? 'Lost Art ID'
        : 'http://terminology.lido-schema.org/lido00113';
      const repositoryWorkIdValue = isLost
        ? lostArtUrl
        : inventoryNumber.split('_').slice(2).join('_');

      repositorySet.ele('lido:workID', {
        'lido:type': repositoryWorkIdType,
      }).txt(repositoryWorkIdValue);
    }
    //   │  └─ End: lido:workID

    //   │  ├─ lido:repositoryLocation (Geographic location with GND place identifier)
    if (languageData.de.location
      && (languageData.de.location.url || languageData.de.location.term)) {
      const repositoryLocation = repositorySet.ele('lido:repositoryLocation');

      if (languageData.de.location.url) {
        repositoryLocation.ele('lido:placeID', {
          'lido:type': 'http://terminology.lido-schema.org/lido00099',
        }).txt(languageData.de.location.url);
      }

      const namePlaceSet = repositoryLocation.ele('lido:namePlaceSet');

      if (languageData.de.location.term) {
        namePlaceSet.ele('lido:appellationValue', {
          'lido:pref': 'http://terminology.lido-schema.org/lido00169',
          'xml:lang': 'de',
        }).txt(languageData.de.location.term);
      }

      if (languageData.en && languageData.en.location && languageData.en.location.term) {
        namePlaceSet.ele('lido:appellationValue', {
          'lido:pref': 'http://terminology.lido-schema.org/lido00169',
          'xml:lang': 'en',
        }).txt(languageData.en.location.term);
      }
    }
    //   │  └─ End: lido:repositoryLocation

    //   │  ├─ lido:repositorySet (former owner, only for lost works)
    if (isLost && languageData.de.owner) {
      const ownerData = getRepositoryID(languageData.de.owner);
      const ownerDisplayNameDe = ownerData.displayNameDe || languageData.de.owner;
      const ownerDisplayNameEn = ownerData.displayNameEn
        || languageData.en.owner || languageData.de.owner;
      const ownerRepositorySet = repositoryWrap.ele('lido:repositorySet', {
        'lido:type': 'http://terminology.lido-schema.org/lido01019',
      });

      const ownerRepositoryName = ownerRepositorySet.ele('lido:repositoryName');

      if (ownerData && ownerData.repositoryID) {
        ownerRepositoryName.ele('lido:legalBodyID', {
          'lido:type': 'http://terminology.lido-schema.org/lido00099',
        }).txt(ownerData.repositoryID);
      }

      ownerRepositoryName.ele('lido:legalBodyName')
        .ele('lido:appellationValue', {
          'lido:pref': 'http://terminology.lido-schema.org/lido00169',
          'xml:lang': 'de',
        })
        .txt(ownerDisplayNameDe)
        .up()
        .ele('lido:appellationValue', {
          'lido:pref': 'http://terminology.lido-schema.org/lido00169',
          'xml:lang': 'en',
        })
        .txt(ownerDisplayNameEn);

      ownerRepositorySet.ele('lido:workID', {
        'lido:type': 'http://terminology.lido-schema.org/lido00113',
      }).txt(inventoryNumber.split('_').slice(2).join('_'));
    }
    //   │  └─ End: lido:repositorySet (former owner)
    //   └─ End: lido:repositoryWrap

    //   ├─ lido:displayStateEditionWrap
    // The edition's reference (e.g. VD16) is part of displayEdition, not a
    // separate lido:sourceStateEdition: it belongs to the edition only.
    const conditionDe = this.splitStateEdition(languageData.de.condition);
    const conditionEn = this.splitStateEdition(languageData.en.condition);

    if (conditionDe.state || conditionEn.state) {
      const displayStateEditionWrap = objectIdentificationWrap
        .ele('lido:displayStateEditionWrap');

      // displayState
      if (conditionDe.state) {
        displayStateEditionWrap.ele('lido:displayState', {
          'xml:lang': 'de',
        }).txt(conditionDe.state);
      }

      if (conditionEn.state) {
        displayStateEditionWrap.ele('lido:displayState', {
          'xml:lang': 'en',
        }).txt(conditionEn.state);
      }

      // displayEdition (including its reference)
      if (conditionDe.edition) {
        displayStateEditionWrap.ele('lido:displayEdition', {
          'xml:lang': 'de',
        }).txt(conditionDe.edition);
      }

      if (conditionEn.edition) {
        displayStateEditionWrap.ele('lido:displayEdition', {
          'xml:lang': 'en',
        }).txt(conditionEn.edition);
      }
    }
    //   └─ End: lido:displayStateEditionWrap

    //   ├─ lido:objectDescriptionWrap
    const objectDescriptionWrap = objectIdentificationWrap.ele('lido:objectDescriptionWrap');

    // extractTextAndCitation of descriptive_note_value

    const descriptiveNoteValueDe = this.extractTextAndCitation(
      languageData.de.descriptive_note_value,
    );
    const descriptiveNoteValueEn = this.extractTextAndCitation(
      languageData.en.descriptive_note_value,
    );

    const splitDe = this.splitDescriptiveNote(descriptiveNoteValueDe.text);
    const splitEn = this.splitDescriptiveNote(descriptiveNoteValueEn.text);

    // Drawing descriptions may run longer than print descriptions before
    // they need to be shortened for LIDO export. When a description is
    // shortened, a "[...]" marker and the language-specific CDA work link are
    // appended so readers can continue with the full text on lucascranach.org.
    const descriptionMaxLength = isDrawing ? 1100 : 500;
    const originalDescriptionDe = splitDe.description;
    const originalDescriptionEn = splitEn.description;
    splitDe.description = this.truncateWithCdaLink(
      splitDe.description, descriptionMaxLength, `${baseUrl}/de/${inventoryNumber}`,
    );
    splitEn.description = this.truncateWithCdaLink(
      splitEn.description, descriptionMaxLength, `${baseUrl}/en/${inventoryNumber}`,
    );
    const isTruncatedDe = splitDe.description !== originalDescriptionDe;
    const isTruncatedEn = splitEn.description !== originalDescriptionEn;

    //   │  ├─ lido:objectDescriptionSet (general description - one per paragraph)
    const deParagraphs = splitDe.description
      ? splitDe.description.split(/\n\n+/).map(p => p.trim()).filter(p => p)
      : [];
    const enParagraphs = splitEn.description
      ? splitEn.description.split(/\n\n+/).map(p => p.trim()).filter(p => p)
      : [];

    const paragraphCount = Math.max(deParagraphs.length, enParagraphs.length, 1);

    for (let i = 0; i < paragraphCount; i++) {
      const objectDescriptionSet = objectDescriptionWrap.ele('lido:objectDescriptionSet');

      if (deParagraphs[i]) {
        objectDescriptionSet.ele('lido:descriptiveNoteValue', {
          'xml:lang': 'de',
        }).txt(deParagraphs[i]);
      }

      if (enParagraphs[i]) {
        objectDescriptionSet.ele('lido:descriptiveNoteValue', {
          'xml:lang': 'en',
        }).txt(enParagraphs[i]);
      }

      if (i === 0 && descriptiveNoteValueDe.citation !== '') {
        objectDescriptionSet.ele('lido:sourceDescriptiveNote')
          .txt(descriptiveNoteValueDe.citation);
        this.addObjectDescriptionRights(objectDescriptionSet, descriptiveNoteValueDe.citation);
      }
    }

    //   │  ├─ lido:objectDescriptionSet (Footnotes / Anmerkungen)
    // Only footnotes that are still referenced ("[n]") in the exported,
    // possibly shortened description are exported, per language. Footnotes
    // whose reference was cut off, and unnumbered footnote blocks that cannot
    // be tied to the text, are left out.
    const deReferences = this.extractFootnoteReferences(splitDe.description);
    const enReferences = this.extractFootnoteReferences(splitEn.description);
    const deMap = new Map(
      this.parseAnnotations(splitDe.footnotes)
        .filter(a => deReferences.has(a.number))
        .map(a => [a.number, a]),
    );
    const enMap = new Map(
      this.parseAnnotations(splitEn.footnotes)
        .filter(a => enReferences.has(a.number))
        .map(a => [a.number, a]),
    );
    const annotationNumbers = [...new Set([...deMap.keys(), ...enMap.keys()])].sort((a, b) => a - b);

    for (const num of annotationNumbers) {
      const deAnnotation = deMap.get(num);
      const enAnnotation = enMap.get(num);

      const annotationSet = objectDescriptionWrap.ele('lido:objectDescriptionSet', {
        'lido:type': `Anm. ${num}`,
      });

      if (deAnnotation) {
        annotationSet.ele('lido:descriptiveNoteValue', { 'xml:lang': 'de' }).txt(deAnnotation.text);
      }
      if (enAnnotation) {
        annotationSet.ele('lido:descriptiveNoteValue', { 'xml:lang': 'en' }).txt(enAnnotation.text);
      }
    }

    //   │  ├─ lido:objectDescriptionSet (Additional text information / Forschungsgeschichte)
    // Currently disabled - uncomment to re-enable this description set.
    // if (languageData.de.additional_text_information_text
    //   && languageData.de.additional_text_information_text.length > 0) {
    //   languageData.de.additional_text_information_text.forEach((item) => {
    //     if (!item.text) return;
    //
    //     const additionalTextInfoDe = this.extractTextAndCitation(item.text);
    //
    //     const additionalTextDescriptionSet = objectDescriptionWrap.ele('lido:objectDescriptionSet', {
    //       'lido:type': 'Forschungsgeschichte',
    //     });
    //
    //     additionalTextDescriptionSet.ele('lido:descriptiveNoteValue', {
    //       'xml:lang': 'de',
    //     }).txt(additionalTextInfoDe.text);
    //
    //     if (additionalTextInfoDe.citation !== '') {
    //       additionalTextDescriptionSet.ele('lido:sourceDescriptiveNote')
    //         .txt(additionalTextInfoDe.citation);
    //     }
    //   });
    // }

    //   │  ├─ lido:objectDescriptionSet (Sources / Quellen)
    // In print descriptions with footnotes (KKL texts) the "Quellen / Publikationen"
    // block only lists abbreviations of the research literature, not sources, so it
    // is left out there. Only the German text is evaluated: some English print
    // descriptions carry an unrelated appendix after a footnote separator.
    // Once a description has been shortened (and points to the full text on
    // lucascranach.org), no further text from it is exported: its sources
    // block (literature, book editions) is left out for that language.
    const isPrint = languageData.de.classification === 'Druckgrafik';
    const skipSources = isPrint && Boolean(splitDe.footnotes);
    const sourcesDe = isTruncatedDe ? '' : splitDe.sources;
    const sourcesEn = isTruncatedEn ? '' : splitEn.sources;

    if (!skipSources && (sourcesDe || sourcesEn)) {
      const sourcesDescriptionSet = objectDescriptionWrap.ele('lido:objectDescriptionSet', {
        'lido:type': 'Quellen',
      });

      if (sourcesDe) {
        sourcesDescriptionSet.ele('lido:descriptiveNoteValue', {
          'xml:lang': 'de',
        }).txt(sourcesDe);
      }

      if (sourcesEn) {
        sourcesDescriptionSet.ele('lido:descriptiveNoteValue', {
          'xml:lang': 'en',
        }).txt(sourcesEn);
      }
    }


    //   │  └─ lido:objectDescriptionSet (Provenance)
    const provenanceDe = this.extractTextAndCitation(languageData.de.provenance);
    const provenanceEn = this.extractTextAndCitation(languageData.en.provenance);

    if (languageData.de.provenance || languageData.en.provenance || provenanceDe.citation !== '') {
      const provenanceDescriptionSet = objectDescriptionWrap.ele('lido:objectDescriptionSet', {
        'lido:type': 'http://terminology.lido-schema.org/lido01110',
      });

      if (languageData.de.provenance) {
        provenanceDescriptionSet.ele('lido:descriptiveNoteValue', {
          'xml:lang': 'de',
        }).txt(provenanceDe.text.replace(/^- /, ''));
      }

      if (languageData.en.provenance) {
        provenanceDescriptionSet.ele('lido:descriptiveNoteValue', {
          'xml:lang': 'en',
        }).txt(provenanceEn.text);
      }

      if (provenanceDe.citation !== '') {
        provenanceDescriptionSet.ele('lido:sourceDescriptiveNote')
          .txt(provenanceDe.citation);
        this.addObjectDescriptionRights(provenanceDescriptionSet, provenanceDe.citation);
      }
    }


    //   └─ End: lido:objectDescriptionWrap

    //   ├─ lido:objectMeasurementsWrap
    const objectMeasurementsWrap = objectIdentificationWrap.ele('lido:objectMeasurementsWrap');

    // Dimensions are taken exclusively from the Abzug's own data. The referenced
    // object (Werknormdatensatz) only holds the min-max range across all of its
    // Abzüge, so falling back to it here would misrepresent this exemplar's
    // actual measurements.
    const allPairsDe = this.extractAllDimensionPairs(languageData.de.dimensions);
    const allPairsEn = this.extractAllDimensionPairs(languageData.en.dimensions);

    //   │  ├─ lido:objectMeasurementsSet (per dimension pair)
    allPairsDe.forEach((pairDe, index) => {
      const pairEn = allPairsEn[index];
      const measurementsSet = objectMeasurementsWrap.ele('lido:objectMeasurementsSet');

      measurementsSet.ele('lido:displayObjectMeasurements', {
        'xml:lang': 'de',
      }).txt(pairDe.display);

      if (pairEn) {
        measurementsSet.ele('lido:displayObjectMeasurements', {
          'xml:lang': 'en',
        }).txt(pairEn.display);
      }

      const objectMeasurements = measurementsSet.ele('lido:objectMeasurements');
      objectMeasurements.ele('lido:measurementsSet')
        .ele('lido:measurementType', {
          'xml:lang': 'de',
        })
        .txt('Höhe x Breite')
        .up()
        .ele('lido:measurementType', {
          'xml:lang': 'en',
        })
        .txt('height x width')
        .up()
        .ele('lido:measurementUnit')
        .txt('mm')
        .up()
        .ele('lido:measurementValue')
        .txt(pairDe.value);

      objectMeasurements.ele('lido:extentMeasurements', {
        'xml:lang': 'de',
      }).txt(pairDe.label);

      if (pairEn) {
        objectMeasurements.ele('lido:extentMeasurements', {
          'xml:lang': 'en',
        }).txt(pairEn.label);
      }
    });
    //   │  └─ End: lido:objectMeasurementsSet (per dimension pair)
    //   └─ End: lido:objectMeasurementsWrap

    //   └─ lido:objectMaterialsTechWrap
    if (languageData.de.objectworktype_value || languageData.en.objectworktype_value) {
      const objectMaterialsTechWrap = objectIdentificationWrap.ele('lido:objectMaterialsTechWrap');
      const objectMaterialsTechSet = objectMaterialsTechWrap.ele('lido:objectMaterialsTechSet');

      const materialsTechData = getMaterialsTechData(languageData.de.objectworktype_value);

      // For prints the medium field is too unspecific as a technique statement
      // ("Druck auf Papier"), so the object work type is used instead. Drawings keep
      // their detailed medium description, which carries the actual technique
      // information ("Feder mit schwarzem Medium, mit Pinsel und grauem Medium
      // laviert ..."); there only the CDA self-citation is dropped.
      const displayMaterialsTechDe = (!isDrawing && languageData.de.objectworktype_value)
        || this.removeCdaTag(languageData.de.display_materials_tech);
      const displayMaterialsTechEn = (!isDrawing && languageData.en.objectworktype_value)
        || this.removeCdaTag(languageData.en.display_materials_tech);

      if (displayMaterialsTechDe) {
        objectMaterialsTechSet.ele('lido:displayMaterialsTech', {
          'xml:lang': 'de',
        }).txt(displayMaterialsTechDe);
      }

      if (displayMaterialsTechEn) {
        objectMaterialsTechSet.ele('lido:displayMaterialsTech', {
          'xml:lang': 'en',
        }).txt(displayMaterialsTechEn);
      }

      // Add lido:materialsTech based on objectworktype_value
      if (materialsTechData) {
        objectMaterialsTechSet.ele('lido:materialsTech')
          .ele('lido:termMaterialsTech', {
            'lido:type': 'http://terminology.lido-schema.org/lido00131',
          })
          .ele('lido:conceptID', {
            'lido:type': 'http://terminology.lido-schema.org/lido0009',
          })
          .txt(materialsTechData.conceptID)
          .up()
          .ele('lido:term', {
            'xml:lang': 'de',
          })
          .txt(materialsTechData.termDe)
          .up()
          .ele('lido:term', {
            'xml:lang': 'en',
          })
          .txt(materialsTechData.termEn);
      }
    }
    //   └─ End: lido:objectMaterialsTechWrap
    // └─ lido:objectIdentificationWrap──────────────────────────────────┘

    // ┌─ lido:eventWrap ───────────────────────────────────────────────────────┐

    const eventWrap = descriptiveMetadata.ele('lido:eventWrap');

    const involvedPersonsReferencedDe = languageData.de.involved_persons_referenced;
    const involvedPersonsReferencedEn = languageData.en.involved_persons_referenced;

    const involvedPersonsDe = languageData.de.involved_persons;
    const involvedPersonsEn = languageData.en.involved_persons;

    // Group PRINTER and PUBLISHER persons from involvedPersons (DE/EN paired by index)
    const involvedPersonsPrinter = [];
    const involvedPersonsPublisher = [];
    involvedPersonsDe.forEach((person, index) => {
      if (person.roleType === 'PRINTER') {
        const personEn = involvedPersonsEn[index];
        involvedPersonsPrinter.push({
          personDe: person,
          personEn: (personEn && personEn.roleType === 'PRINTER') ? personEn : null,
        });
      } else if (person.roleType === 'PUBLISHER') {
        const personEn = involvedPersonsEn[index];
        involvedPersonsPublisher.push({
          personDe: person,
          personEn: (personEn && personEn.roleType === 'PUBLISHER') ? personEn : null,
        });
      }
    });

    // In TMS, the records of print exemplars (Abzüge) sometimes carry an
    // "artist" of their own. It is not shown in the CDA and would wrongly end up
    // as "Herstellung" (production) here, so for prints the artists of the
    // exemplar itself (involved_persons, not overwritten by the referenced
    // object) are left out; artists of the Werknormdatensatz, merged into
    // involved_persons_referenced, are kept. An artist entry identical in both
    // records would be left out as well, which does not occur in the data.
    // Drawings keep their artists.
    const exemplarArtists = new Set(
      (isPrint ? involvedPersonsDe : [])
        .filter((person) => person.roleType === 'ARTIST')
        .map((person) => JSON.stringify(person)),
    );
    const isExemplarArtist = (person) => exemplarArtists.has(JSON.stringify(person));

    // Group persons by role type (ARTIST, PRINTER, PRINTMAKER, etc.)
    const personsByRoleTypeReferenced = {};
    involvedPersonsReferencedDe.forEach((person, index) => {
      if (isExemplarArtist(person)) return;
      const { roleType } = person;
      if (!personsByRoleTypeReferenced[roleType]) {
        personsByRoleTypeReferenced[roleType] = [];
      }
      personsByRoleTypeReferenced[roleType].push({
        personDe: person,
        personEn: involvedPersonsReferencedEn[index] || null,
      });
    });

    if (involvedPersonsPrinter.length > 0) {
      personsByRoleTypeReferenced.PRINTER = involvedPersonsPrinter;
    }

    if (involvedPersonsPublisher.length > 0) {
      personsByRoleTypeReferenced.PUBLISHER = involvedPersonsPublisher;
    }

    // Create a separate lido:event element per role type
    // UNKNOWN role types are placeholder entries (no id/name) and don't map to a
    // meaningful LIDO event type, so they're skipped instead of emitting
    // "nicht spezifiziert" events.
    Object.keys(personsByRoleTypeReferenced).forEach((roleType) => {
      if (roleType === 'UNKNOWN') {
        return;
      }
      const persons = personsByRoleTypeReferenced[roleType];
      const eventData = getEventDataByRoleType(roleType);

      //   ├─ lido:event (for role type: ${roleType})
      const eventSet = eventWrap.ele('lido:eventSet');
      const event = eventSet.ele('lido:event');
      //   │  ├─ lido:eventType
      const eventType = event.ele('lido:eventType');
      eventType.ele('lido:conceptID', {
        'lido:type': 'http://terminology.lido-schema.org/lido00099',
        'lido:source': 'http://terminology.lido-schema.org/eventType',
      }).txt(eventData.eventType.conceptID);
      eventType.ele('lido:term', {
        'xml:lang': 'de',
      }).txt(eventData.eventType.termDe);
      eventType.ele('lido:term', {
        'xml:lang': 'en',
      }).txt(eventData.eventType.termEn);

      //   │  ├─ lido:eventActor (for all persons of this role type, if any)
      if (persons.length > 0) {
        persons.forEach(({ personDe, personEn }, personIndex) => {
          const actorNameDe = personDe.name || personDe.suffix;
          if (!actorNameDe) return;

          const actorNameEn = personEn && (personEn.name || personEn.suffix);

          const hasAttribution = personIndex > 0;
          const eventActor = event.ele('lido:eventActor');
          eventActor.ele('lido:displayActorInRole', {
            'xml:lang': 'de',
          }).txt(hasAttribution ? `${actorNameDe}, zugeschrieben an` : actorNameDe);

          if (actorNameEn) {
            eventActor.ele('lido:displayActorInRole', {
              'xml:lang': 'en',
            }).txt(hasAttribution ? `${actorNameEn}, attributed to` : actorNameEn);
          }

          const actorInRole = eventActor.ele('lido:actorInRole');
          const actor = actorInRole.ele('lido:actor', {
            'lido:type': 'http://terminology.lido-schema.org/lido00163',
          });
          actor.ele('lido:actorID', {
            'lido:type': 'http://terminology.lido-schema.org/lido00099',
          }).txt(getPersonGND(actorNameDe));

          const nameActorSet = actor.ele('lido:nameActorSet');
          nameActorSet.ele('lido:appellationValue', {
            'xml:lang': 'de',
          }).txt(actorNameDe);

          if (actorNameEn) {
            nameActorSet.ele('lido:appellationValue', {
              'xml:lang': 'en',
            }).txt(actorNameEn);
          }

          const roleActor = actorInRole.ele('lido:roleActor');
          if (eventData.roleActor.conceptID) {
            roleActor.ele('lido:conceptID', {
              'lido:type': 'http://terminology.lido-schema.org/lido00099',
            }).txt(eventData.roleActor.conceptID);
          }
          roleActor.ele('lido:term', {
            'xml:lang': 'de',
          }).txt(personDe.role);

          if (personEn) {
            roleActor.ele('lido:term', {
              'xml:lang': 'en',
            }).txt(personEn.role);
          }

          // From second person onwards: attribution qualifier "attributed to"
          if (hasAttribution) {
            actorInRole.ele('lido:attributionQualifierActor')
              .ele('lido:conceptID', {
                'lido:type': 'http://terminology.lido-schema.org/lido00099',
              }).txt('http://vocab.getty.edu/aat/300404269')
              .up()
              .ele('lido:term', {
                'xml:lang': 'de',
              })
              .txt('zugeschrieben an')
              .up()
              .ele('lido:term', {
                'xml:lang': 'en',
              })
              .txt('attributed to');
          }
        });
      }

      if (roleType === 'INVENTOR' || roleType === 'PRINTER' || roleType === 'ARTIST') {
        let eventDateData = {};
        if (roleType === 'INVENTOR') {
          eventDateData = {
            datedDe: languageData.de.date_referenced.dated,
            datedEn: languageData.en.date_referenced.dated,
            begin: languageData.en.date_referenced.begin,
            end: languageData.en.date_referenced.end,
          };
        } else if (roleType === 'PRINTER') {
          eventDateData = {
            datedDe: languageData.de.dating,
            datedEn: languageData.en.dating,
            begin: languageData.en.dating_begin,
            end: languageData.en.dating_end,
          };
        } else if (roleType === 'ARTIST') {
          eventDateData = {
            datedDe: languageData.de.date_referenced.dated,
            datedEn: languageData.en.date_referenced.dated,
            begin: languageData.en.date_referenced.begin,
            end: languageData.en.date_referenced.end,
          };
        }

        const eventDate = event.ele('lido:eventDate');

        eventDate.ele('lido:displayDate', {
          'xml:lang': 'de',
        }).txt(eventDateData.datedDe);

        eventDate.ele('lido:displayDate', {
          'xml:lang': 'en',
        }).txt(eventDateData.datedEn);

        const date = eventDate.ele('lido:date');

        date.ele('lido:earliestDate', {
          'lido:type': 'http://terminology.lido-schema.org/lido00529',
        }).txt(eventDateData.begin.toString());

        date.ele('lido:latestDate', {
          'lido:type': 'http://terminology.lido-schema.org/lido00529',
        }).txt(eventDateData.end.toString());
      }

      //   │  └─ lido:eventDate (only for the designated role type)
    });
    // └─ lido:eventWrap─────────────────────────────────────────────────┘

    // ┌─ lido:objectRelationWrap ──────────────────────────────────────────────┐
    const relatedWorksWrap = descriptiveMetadata.ele('lido:objectRelationWrap')
      .ele('lido:relatedWorksWrap');

    //   ├─ lido:relatedWorkSet (skip for drawings)
    if (!isDrawing) {
      const relatedWorkSet = relatedWorksWrap.ele('lido:relatedWorkSet');
      const relatedObject = relatedWorkSet.ele('lido:relatedWork').ele('lido:object');

      const gndReference = this.getCatalogReference(languageData.de.catalog_work_references, 'GND');
      if (gndReference) {
        relatedObject.ele('lido:objectID', {
          'lido:type': 'http://terminology.lido-schema.org/lido00099',
        }).txt(gndReference);
      }

      relatedObject.ele('lido:objectID', {
        'lido:type': 'http://terminology.lido-schema.org/lido00100',
        'lido:source': `${domain}`,
      }).txt(`${languageData.de.inventory_number_referenced}`);

      const bartschNumber = this.getCatalogReference(languageData.de.catalog_work_references, 'Bartsch');
      if (bartschNumber) {
        relatedObject.ele('lido:objectID', {
          'lido:type': 'http://terminology.lido-schema.org/lido00100',
          'lido:source': 'http://d-nb.info/gnd/4405115-3',
        }).txt(`Bartsch ${bartschNumber}`);
      }

      //   │  ├─ lido:relatedWorkRelType
      relatedWorkSet.ele('lido:relatedWorkRelType')
        .ele('skos:Concept', {
          'rdf:about': 'http://terminology.lido-schema.org/lido00627',
        })
        .ele('skos:prefLabel', {
          'xml:lang': 'de',
        })
        .txt('ist Exemplar von')
        .up()
        .ele('skos:prefLabel', {
          'xml:lang': 'en',
        })
        .txt('is example of');
    }

    languageData.de.publications.forEach((publication) => {
      relatedWorksWrap.ele('lido:relatedWorkSet')
        .ele('lido:relatedWork')
        .ele('lido:object')
        .ele('lido:objectNote')
        .txt((() => {
          const stripHtml = (str) => (str ? str.replace(/<[^>]+>/g, '') : str);
          const parts = [
            publication.authors,
            stripHtml(publication.title),
            publication.publish_location,
            publication.publish_date,
          ].filter(Boolean);
          const pageStr = publication.pageNumber ? `, S. ${publication.pageNumber}` : '';
          return parts.join(', ') + pageStr;
        })())
        .up()
        .up()
        .up()
        .ele('lido:relatedWorkRelType')
        .ele('lido:conceptID', {
          'lido:type': 'http://terminology.lido-schema.org/lido00099',
        })
        .txt('http://terminology.lido-schema.org/lido00617')
        .up()
        .ele('lido:term', {
          'xml:lang': 'de',
        })
        .txt('ist dokumentiert in')
        .up()
        .ele('lido:term', {
          'xml:lang': 'en',
        })
        .txt('is documented in');
    });

    //   ├─ lido:relatedWorkSet (related in content)
    if (languageData.de.related_in_content_to && languageData.de.related_in_content_to.length > 0) {
      const relatedWork = languageData.de.related_in_content_to[0];
      const relatedTitle = relatedWork.title || 'nicht vorhanden';

      relatedWorksWrap.ele('lido:relatedWorkSet')
        .ele('lido:relatedWork')
        .ele('lido:object')
        .ele('lido:objectWebResource')
        .txt(`${baseUrl}${primaryLanguage}/${relatedWork.inventoryNumber}`)
        .up()
        .ele('lido:objectNote')
        .txt(relatedTitle)
        .up()
        .up()
        .up()
        .ele('lido:relatedWorkRelType')
        .ele('lido:conceptID', {
          'lido:type': 'http://terminology.lido-schema.org/lido00099',
        })
        .txt('http://terminology.lido-schema.org/lido00263')
        .up()
        .ele('lido:term', {
          'xml:lang': 'de',
        })
        .txt('hat Bezug zu')
        .up()
        .ele('lido:term', {
          'xml:lang': 'en',
        })
        .txt('is related to');
    }
    //   └─ End: lido:relatedWorkSet (related in content)
    // └─ lido:objectRelationWrap─────────────────────────────────────────┘

    // ╔═══════════════════════════════════════════════════════════════════════════╗
    // ║  lido:administrativeMetadata                                              ║
    // ╚═══════════════════════════════════════════════════════════════════════════╝
    const administrativeMetadata = lido.ele('lido:administrativeMetadata', { 'xml:lang': primaryLanguage });

    // ┌─ lido:rightsWorkWrap ──────────────────────────────────────────────────┐
    const rightsWorkWrap = administrativeMetadata.ele('lido:rightsWorkWrap');
    const rightsWorkSet = rightsWorkWrap.ele('lido:rightsWorkSet');
    //   ├─ lido:rightsType (Specific information about rights)
    rightsWorkSet.ele('lido:rightsType', {
      'lido:type': 'http://terminology.lido-schema.org/lido00921',
    })
      .ele('skos:Concept', {
        'rdf:about': 'http://creativecommons.org/publicdomain/mark/1.0/',
      })
      .ele('skos:prefLabel', {
        'xml:lang': 'de',
      })
      .txt('Kein Urheberrechtsschutz')
      .up()
      .ele('skos:prefLabel', {
        'xml:lang': 'en',
      })
      .txt('No Copyright');
    //   └─ End: lido:rightsType

    //   ├─ lido:creditLine
    rightsWorkSet.ele('lido:creditLine')
      .txt('gemeinfrei');
    //   └─ End: lido:creditLine
    // └─ lido:rightsWorkWrap─────────────────────────────────────────────────┘

    // ┌─ lido:recordWrap ──────────────────────────────────────────────────────┐
    const recordWrap = administrativeMetadata.ele('lido:recordWrap');
    //   ├─ lido:recordID
    recordWrap
      .ele('lido:recordID', {
        'lido:type': 'http://terminology.lido-schema.org/lido00100',
      }).txt(`${inventoryNumber}/record`);
    //   └─ End: lido:recordID

    //   ├─ lido:recordType
    const recordType = recordWrap.ele('lido:recordType');
    recordType.ele('lido:conceptID', {
      'lido:type': 'http://terminology.lido-schema.org/lido00099',
    }).txt('http://terminology.lido-schema.org/lido00141');

    const einzelobjektDe = translations.getTranslation('einzelobjekt', 'de');
    const einzelobjektEn = translations.getTranslation('einzelobjekt', 'en');

    if (einzelobjektDe) {
      recordType.ele('lido:term', {
        'xml:lang': 'de',
      }).txt(einzelobjektDe);
    }

    if (einzelobjektEn) {
      recordType.ele('lido:term', {
        'xml:lang': 'en',
      }).txt(einzelobjektEn);
    }
    //   └─ End: lido:recordType

    //   ├─ lido:recordSource
    const recordSource = recordWrap.ele('lido:recordSource');
    const recordSourceRepoData = getRepositoryID('Cranach Digital Archive');
    recordSource.ele('lido:legalBodyID', {
      'lido:type': 'http://terminology.lido-schema.org/lido00099',
    }).txt(recordSourceRepoData.repositoryID);
    recordSource.ele('lido:legalBodyName').ele('lido:appellationValue').txt('Cranach Digital Archive');
    recordSource
      .ele('lido:legalBodyWeblink')
      .txt(`${domain}`);
    //   └─ End: lido:recordSource
    // └─ lido:recordWrap─────────────────────────────────────────────────────┘

    recordWrap.ele('lido:recordRights')
      .ele('lido:rightsType', {
        'lido:type': 'http://terminology.lido-schema.org/lido00921',
      })
      .ele('skos:Concept', {
        'rdf:about': 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
      })
      .ele('skos:prefLabel', {
        'xml:lang': 'de',
      })
      .txt('Namensnennung-Nicht kommerziell-Share Alike 4.0 International')
      .up()
      .ele('skos:prefLabel', {
        'xml:lang': 'en',
      })
      .txt('Attribution-NonCommercial-ShareAlike 4.0 International');

    recordWrap.ele('lido:recordInfoSet', {
      'lido:type': 'http://terminology.lido-schema.org/lido00471',
    }).ele('lido:recordInfoLink')
      .txt(`${sourceUrl}`);

    // ┌─ lido:resourceWrap ────────────────────────────────────────────────────┐
    const resourceWrap = administrativeMetadata.ele('lido:resourceWrap');

    // Map category keys to German descriptions
    const categoryDescriptions = {
      overall: 'Gesamtansicht',
      detail: 'Detailansicht',
      conservation: 'Restaurierungsaufnahme',
      irr: 'Infrarotaufnahme',
      photomicrograph: 'Mikroskopaufnahme',
      reverse: 'Rückseitenaufnahme',
      transmitted_light: 'Durchlichtaufnahme',
      uv_light: 'UV-Flureszenzaufnahme',
      other: 'Weitere Ansicht',
    };

    // Process only images from the 'overall' category
    const allImagesWithCategory = [];
    const imageCategories = languageData.de.images || {};
    const overallCategory = imageCategories.overall;
    if (overallCategory && overallCategory.images && Array.isArray(overallCategory.images)) {
      overallCategory.images.forEach((image) => {
        allImagesWithCategory.push({
          ...image,
          category: 'overall',
        });
      });
    }

    // Create a resourceSet for each image
    allImagesWithCategory.forEach((imageWithCategory) => {
      const image = imageWithCategory;
      //   ├─ lido:resourceSet (per image)
      const resourceSet = resourceWrap.ele('lido:resourceSet');

      //   │  ├─ lido:resourceID
      resourceSet.ele('lido:resourceID', {
        'lido:type': 'http://terminology.lido-schema.org/lido00100',
      }).txt(image.id);

      const addRepresentation = (sizeData, type) => {
        const rep = resourceSet.ele('lido:resourceRepresentation', {
          'lido:type': type,
        });
        rep.ele('lido:linkResource', {
          'lido:formatResource': 'image/jpeg',
        }).txt(sizeData.src);

        const measurements = rep.ele('lido:resourceMeasurementsSet');
        measurements.ele('lido:measurementType')
          .ele('skos:Concept', {
            'rdf:about': 'http://www.wikidata.org/wiki/Q35059',
          })
          .ele('skos:prefLabel', { 'xml:lang': 'en' }).txt('width')
          .up()
          .ele('skos:prefLabel', { 'xml:lang': 'de' }).txt('Breite')
          .up()
          .ele('skos:mappingRelation').txt('http://vocab.getty.edu/aat/300055647');
        measurements.ele('lido:measurementUnit')
          .ele('skos:Concept', {
            'rdf:about': 'http://www.wikidata.org/wiki/Q355198',
          })
          .ele('skos:prefLabel', { 'xml:lang': 'en' }).txt('pixel')
          .up()
          .ele('skos:prefLabel', { 'xml:lang': 'de' }).txt('Pixel')
          .up()
          .ele('skos:mappingRelation').txt('http://vocab.getty.edu/aat/300266190');
        measurements.ele('lido:measurementValue')
          .txt(sizeData.dimensions.width.toString());
      };

      //   │  ├─ lido:resourceRepresentation (thumbnail small — lido00451)
      if (image.sizes.small) {
        addRepresentation(image.sizes.small, 'http://terminology.lido-schema.org/lido00451');
      }

      //   │  ├─ lido:resourceRepresentation (thumbnail medium — lido00451, only alongside a large high-res image)
      if (image.sizes.medium && image.sizes.large) {
        addRepresentation(image.sizes.medium, 'http://terminology.lido-schema.org/lido00451');
      }

      //   │  ├─ lido:resourceRepresentation (high-resolution large — lido00464 / medium fallback — lido00464)
      const highResImage = image.sizes.large || image.sizes.medium;
      if (highResImage) {
        addRepresentation(highResImage, 'http://terminology.lido-schema.org/lido00464');
      }

      //   │  ├─ lido:resourceType (digital image)
      resourceSet.ele('lido:resourceType')
        .ele('skos:Concept', {
          'rdf:about': 'http://vocab.getty.edu/aat/300215302',
        })
        .ele('skos:prefLabel', {
          'xml:lang': 'en',
        })
        .txt('digital images')
        .up()
        .ele('skos:altLabel', {
          'xml:lang': 'en',
        })
        .txt('digital image')
        .up()
        .up()
        .ele('lido:term')
        .txt('Digitales Bild')
        .up()
        .ele('lido:term', {
          'lido:addedSearchTerm': 'yes',
        })
        .txt('Digitalbild');

      //   │  ├─ lido:resourceDescription (category-specific description)
      const imageMetadata = imageMetadataMap[image.id] || {};
      const categoryDescription = categoryDescriptions[image.category] || 'Weitere Ansicht';
      const resourceDescriptionAttrs = imageMetadata.isDownloadable === false
        ? { 'lido:type': 'download' }
        : {};
      resourceSet.ele('lido:resourceDescription', resourceDescriptionAttrs)
        .txt(imageMetadata.isDownloadable === false ? 'deaktiviert' : categoryDescription);

      //   │  ├─ lido:resourceSource
      const sourceName = (imageMetadata.source?.de || '').replace(/^©\s*/, '');
      const createdName = (imageMetadata.created?.de || '').replace(/^©\s*/, '') || 'Cranach Digital Archive';
      const sourceRepoData = getRepositoryID(sourceName);

      if (sourceRepoData.repositoryID === 'unbekannt') logUnknownSource(sourceName, inventoryNumber);
      else logKnownSource(sourceName, inventoryNumber);

      // resourceSource and rightsHolder must always refer to the same institution.
      // Use sourceName only when it resolves to a known repository; otherwise fall back to TH Köln.
      const rightsHolderRepoData = sourceRepoData.repositoryID !== 'unbekannt'
        ? sourceRepoData
        : getRepositoryID('Technische Hochschule Köln');
      const rightsHolderName = sourceRepoData.repositoryID !== 'unbekannt'
        ? (sourceRepoData.displayNameDe || sourceName)
        : 'Technische Hochschule Köln';

      resourceSet.ele('lido:resourceSource')
        .ele('lido:legalBodyID', {
          'lido:type': 'http://terminology.lido-schema.org/lido00099',
        })
        .txt(rightsHolderRepoData.repositoryID)
        .up()
        .ele('lido:legalBodyName')
        .ele('lido:appellationValue')
        .txt(rightsHolderName);

      //   │  └─ lido:rightsResource
      const rightsResource = resourceSet.ele('lido:rightsResource');

      // Choose rights metadata based on whether the delivered image carries a watermark.
      if (imageMetadata.hasWatermark) {
        // Watermarked derivatives are exposed under a restrictive CC BY-NC-SA license.
        rightsResource.ele('lido:rightsType', {
          'lido:type': 'http://terminology.lido-schema.org/lido00921',
        })
          .ele('skos:Concept', {
            'rdf:about': 'http://creativecommons.org/licenses/by-nc-sa/4.0/',
          })
          .ele('skos:prefLabel', {
            'xml:lang': 'de',
          })
          .txt('Namensnennung - Nicht kommerziell - Weitergabe unter gleichen Bedingungen 4.0 international')
          .up()
          .ele('skos:prefLabel', {
            'xml:lang': 'en',
          })
          .txt('Attribution-NonCommercial-ShareAlike 4.0 International');
      } else {
        // Unwatermarked resources are exposed as Public Domain Mark (no copyright restrictions).
        rightsResource.ele('lido:rightsType', {
          'lido:type': 'http://terminology.lido-schema.org/lido00921',
        })
          .ele('skos:Concept', {
            'rdf:about': 'http://creativecommons.org/publicdomain/mark/1.0/',
          })
          .ele('skos:prefLabel', {
            'xml:lang': 'de',
          })
          .txt('Kein Urheberrechtsschutz')
          .up()
          .ele('skos:prefLabel', {
            'xml:lang': 'en',
          })
          .txt('No Copyright');
      }

      rightsResource.ele('lido:rightsHolder')
        .ele('lido:legalBodyID', {
          'lido:type': 'http://terminology.lido-schema.org/lido00099',
        })
        .txt(rightsHolderRepoData.repositoryID)
        .up()
        .ele('lido:legalBodyName')
        .ele('lido:appellationValue')
        .txt(rightsHolderName);

      const createdNameForCreditLine = (imageMetadata.created?.de || '').replace(/^©\s*/, '');
      const creditLine = rightsHolderName === 'Technische Hochschule Köln'
        ? 'Cranach Digital Archive'
        : [rightsHolderName, createdNameForCreditLine].filter(Boolean).join(', ') || 'Cranach Digital Archive';
      rightsResource.ele('lido:creditLine')
        .txt(creditLine);
    });
    // └─ lido:resourceWrap───────────────────────────────────────────────────┘

    return root.end({ prettyPrint: true });
  }

  /**
   * Get the content type for LIDO XML
   * @returns {string} MIME type
   */
  getContentType() {
    return 'application/xml';
  }

  /**
   * Remove a trailing CDA self-citation such as '\n[cda 2026]' from a string.
   * Citations attributing a statement to a third party (e.g. '[Rosenberg 1960, 19]')
   * are kept.
   * @param {string} text - The input string
   * @returns {string} The cleaned string
   */
  removeCdaTag(text) {
    if (!text) return text;
    return text.replace(/\n+\[cda \d{4}\]\s*$/, '');
  }

  /**
   * Extract all label:measurement pairs from a dimensions string.
   * @param {string} text - The dimensions string
   *   (e.g., "Blatt: 210 × 165 mm\nPassepartout: 230 × 171 mm\n[citation](url)")
   * @returns {Array<{label: string, value: string, display: string}>}
   *   Array of objects with label, numeric value, and full display text
   * @example
   * // Input: "Sheet: 210 × 165 mm\nMount: 230 × 171 mm\n[citation](url)"
   * // Output: [
   * //   { label: 'Sheet', value: '210 × 165', display: 'Sheet: 210 × 165 mm' },
   * //   { label: 'Mount', value: '230 × 171', display: 'Mount: 230 × 171 mm' },
   * // ]
   */
  extractAllDimensionPairs(text) {
    if (!text) return [];
    const pairs = [];
    const regex = /^([^:\n\][]+):\s*([\d-]+\s*[x×]\s*[\d-]+)\s*mm/gmi;
    let match = regex.exec(text);
    while (match) {
      pairs.push({
        label: match[1].trim(),
        value: match[2],
        display: `${match[1].trim()}: ${match[2]} mm`,
      });
      match = regex.exec(text);
    }
    return pairs;
  }

  /**
   * Get catalog reference by description
   * @param {Array} catalogWorkReferences - Array of catalog reference objects
   * @param {string} description - The description to search for (e.g., 'Bartsch')
   * @returns {string} The formatted catalog reference or empty string if not found
   */
  getCatalogReference(catalogWorkReferences, description) {
    if (!Array.isArray(catalogWorkReferences)) return '';
    const catalogWorkReference = catalogWorkReferences.find(
      (ref) => ref.description === description,
    );
    if (!catalogWorkReference) {
      return '';
    }
    return `${catalogWorkReference.referenceNumber}`;
  }

  /**
   * Extract LostArt URL from markdown provenance text.
   * Expected pattern: [label](https://www.lostart...)
   * @param {string} provenance - Provenance text
   * @returns {string} LostArt URL or empty string if not found/invalid
   */
  extractLostArtUrlFromProvenance(provenance) {
    if (!provenance || typeof provenance !== 'string') return '';

    const markdownLinkMatch = provenance.match(/\[[^\]]+\]\((https?:\/\/[^\s)]+)\)/i);
    if (!markdownLinkMatch) return '';

    const candidateUrl = markdownLinkMatch[1];

    try {
      const parsedUrl = new URL(candidateUrl);
      if (parsedUrl.hostname.toLowerCase().includes('lostart')) {
        return candidateUrl;
      }
    } catch (error) {
      return '';
    }

    return '';
  }

  /**
   * Extract text and citation from a string
   * @param {string} deMarkings - DE markings string with markdown links
   * @param {string} enMarkings - EN markings string with markdown links
   * @returns {Array<{url: string, textDe: string, textEn: string, citation: string}>}
   */
  parseMarkingsEntries(deMarkings, enMarkings) {
    if (!deMarkings) return [];

    const stripQuotes = (text) => {
      if (!text) return text;
      const t = text.trim();
      return t.startsWith("'") && t.endsWith("'") ? t.slice(1, -1) : t;
    };

    const deText = stripQuotes(deMarkings);
    const enText = stripQuotes(enMarkings) || '';
    const linkPattern = /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g;

    const extractEntries = (text) => {
      const linkMatches = [];
      let match;
      linkPattern.lastIndex = 0;
      // eslint-disable-next-line no-cond-assign
      while ((match = linkPattern.exec(text)) !== null) {
        linkMatches.push({
          label: match[1],
          url: match[2],
          fullMatch: match[0],
          endIndex: match.index + match[0].length,
        });
      }

      const entries = linkMatches.map((m, i) => {
        const segStart = i === 0 ? 0 : linkMatches[i - 1].endIndex;
        const segment = text
          .substring(segStart, m.endIndex)
          .replace(m.fullMatch, `[${m.label}]`)
          .replace(/^[\s;,]+/, '')
          .trim();
        return { url: m.url, label: m.label, text: segment };
      });

      return entries;
    };

    const deEntries = extractEntries(deText);
    const enEntries = extractEntries(enText);

    if (deEntries.length === 0) {
      if (!deText.trim()) return [];
      const deParsed = this.extractTextAndCitation(deText.trim());
      const enParsed = this.extractTextAndCitation(enText.trim());
      return [{
        url: '',
        textDe: deParsed.text,
        textEn: enParsed.text,
        citation: deParsed.citation || enParsed.citation,
      }];
    }

    const plainEnEntries = enEntries.filter((e) => !e.url);
    let plainEnIndex = 0;

    return deEntries.map((deEntry) => {
      let enEntry;
      if (deEntry.url) {
        enEntry = enEntries.find((e) => e.url === deEntry.url);
      } else {
        enEntry = plainEnEntries[plainEnIndex++];
      }
      const deParsed = this.extractTextAndCitation(deEntry.text);
      const enParsed = this.extractTextAndCitation(enEntry ? enEntry.text : deEntry.text);
      return {
        url: deEntry.url,
        textDe: deParsed.text,
        textEn: enParsed.text,
        citation: deParsed.citation || enParsed.citation,
      };
    });
  }

  /**
   * Split a condition text into state and edition, separated by the first
   * semicolon or line break. A reference block after a
   * blank line (e.g. VD16 number) is appended to the edition without brackets;
   * without an edition it is omitted.
   * @param {string} text - Condition text, e.g. "Einziger Zustand; Auflage c?)\n\n[VD16 B 4499]"
   * @returns {{state: string, edition: string}}
   * @example
   * // Input: "Einziger Zustand; Auflage c?)\n\n[VD16 B 4499]"
   * // Output: { state: "Einziger Zustand", edition: "Auflage c?), VD16 B 4499" }
   */
  splitStateEdition(text) {
    if (!text) return { state: '', edition: '' };

    const normalize = (s) => s.replace(/\s+/g, ' ').trim();

    // Reference block follows the condition after a blank line
    const [main, ...referenceParts] = text.split(/\n\s*\n/);

    // Strip markdown links and brackets: "[VD16 B 4499]" -> "VD16 B 4499",
    // "[Melanchthon 1564](https://...)" -> "Melanchthon 1564"
    const reference = normalize(referenceParts.join(' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]/g, '$1'));

    // "I. Zustand; Auflage a)" or "Einziger Zustand\n1. Auflage" -> state and edition
    const condition = main.trim();
    const separatorIndex = condition.search(/[;\n]/);
    const state = normalize(separatorIndex === -1 ? condition : condition.slice(0, separatorIndex));
    const edition = separatorIndex === -1 ? '' : normalize(condition.slice(separatorIndex + 1));

    // The reference belongs to the edition; without an edition it is omitted
    return {
      state,
      edition: edition && reference ? `${edition}, ${reference}` : edition,
    };
  }

  /**
   * Extract text and citation from a string
   * @param {string} text - The input string with citation in square brackets at the end
   * @returns {Object} Object with 'text' and 'citation' properties
   * @example
   * // Input: "Some text about art.\n[Exhib Cat. Düsseldorf 2017, 109, no. 7]"
   * // Output: { text: "Some text about art.", citation: "Exhib Cat. Düsseldorf 2017, 109, no. 7" }
   */
  extractTextAndCitation(text) {
    if (!text) return { text: '', citation: '' };

    // Match [label](url) markdown link at end
    const markdownMatch = text.match(/^(.*?)\s*\n?\s*(\[[^\]]+\]\([^)]+\))\s*$/s);
    if (markdownMatch) {
      return {
        text: markdownMatch[1].trim(),
        citation: markdownMatch[2].trim(),
      };
    }

    // Match [label] at end (no URL)
    const match = text.match(/^(.*?)\s*\n?\s*\[([^\]]+)\]\s*$/s);
    if (match) {
      return {
        text: match[1].trim(),
        citation: match[2].trim(),
      };
    }

    // No citation found, return entire text
    return {
      text: text.trim(),
      citation: '',
    };
  }

  /**
   * Append a lido:objectDescriptionRights element to an objectDescriptionSet,
   * crediting the author of the descriptive text under CC BY-SA 4.0.
   * Only applies when the citation ends in "<Name> <year>" (no comma) - e.g.
   * "David Hotchkiss Price 2026" -> rightsHolder "David Hotchkiss Price".
   * Citations that don't end in a bare year (e.g. bibliographic references
   * like "Metzger, Exhib. Cat. Düsseldorf 2017, 270, No. 168") are skipped.
   * @param {Object} descriptionSet - The lido:objectDescriptionSet xmlbuilder2 node
   * @param {string} citation - The sourceDescriptiveNote text to derive the name from
   */
  addObjectDescriptionRights(descriptionSet, citation) {
    const match = citation.match(/^(.*\S)\s+\d{4}$/);
    if (!match) return;

    const rights = descriptionSet.ele('lido:objectDescriptionRights');
    rights.ele('lido:rightsType', {
      'lido:type': 'http://terminology.lido-schema.org/lido00921',
    })
      .ele('lido:conceptID', {
        'lido:type': 'http://terminology.lido-schema.org/lido00099',
      })
      .txt('https://creativecommons.org/licenses/by-sa/4.0/');
    rights.ele('lido:rightsHolder')
      .ele('lido:legalBodyName')
      .ele('lido:appellationValue')
      .txt(match[1]);
  }

  /**
   * Split a footnotes string into individual numbered annotations.
   * Recognises entries starting with [n] at the beginning of a line.
   * Returns an empty array when no numbered entries are found.
   *
   * @param {string} text - The footnotes block (already trimmed)
   * @returns {Array<{number: number, text: string}>}
   */
  parseAnnotations(text) {
    if (!text) return [];
    const parts = text.split(/(?=^\[\d+\])/m);
    const annotations = parts.map(part => {
      const match = part.match(/^\[(\d+)\]\s*([\s\S]*)/);
      if (!match) return null;
      return { number: parseInt(match[1], 10), rawText: part.trim(), text: match[2].trim() };
    }).filter(Boolean);
    return annotations;
  }

  /**
   * Collect the footnote numbers referenced in a description text,
   * e.g. "...übertragen wurde.[1]" or "...von Lucas Cranach [2].".
   *
   * @param {string} text
   * @returns {Set<number>}
   */
  extractFootnoteReferences(text) {
    if (!text) return new Set();
    return new Set([...text.matchAll(/\[(\d+)\]/g)].map(m => parseInt(m[1], 10)));
  }

  /**
   * Split a long descriptive_note_value into description, footnotes and sources.
   *
   * Markers (matched in order):
   *   - Footnote block: separated by a line of 3+ underscores
   *   - Sources block: introduced by "Quellen / Publikationen:" (DE) or
   *     "Sources / Publications:" / "Bibliography:" / "References:" (EN)
   *
   * Each block is optional. If no marker is found, the entire text is
   * returned as `description`.
   *
   * @param {string} text - Already trimmed text (e.g. output of extractTextAndCitation)
   * @returns {{description: string, footnotes: string, sources: string}}
   */
  splitDescriptiveNote(text) {
    if (!text) return { description: '', footnotes: '', sources: '' };

    const sourcesMarker = /\n+\s*(?:Quellen(?:\s*\/\s*Publikationen)?|Literatur|Bibliografie|Bibliographie|Sources(?:\s*\/\s*Publications)?|Publications|Bibliography|References)\s*:\s*\n?/i;
    const footnoteSeparator = /\n\s*_{3,}\s*\n/;

    let description = text;
    let footnotes = '';
    let sources = '';

    const footnoteParts = description.split(footnoteSeparator);
    if (footnoteParts.length >= 2) {
      description = footnoteParts[0];
      const rest = footnoteParts.slice(1).join('\n________________\n');

      const sourcesIndex = rest.search(sourcesMarker);
      if (sourcesIndex !== -1) {
        footnotes = rest.slice(0, sourcesIndex);
        sources = rest.slice(sourcesIndex).replace(sourcesMarker, '');
      } else {
        footnotes = rest;
      }
    } else {
      const sourcesIndex = description.search(sourcesMarker);
      if (sourcesIndex !== -1) {
        const before = description.slice(0, sourcesIndex);
        sources = description.slice(sourcesIndex).replace(sourcesMarker, '');
        description = before;
      }
    }

    return {
      description: description.trim(),
      footnotes: footnotes.trim(),
      sources: sources.trim(),
    };
  }

  /**
   * Truncate a description and, when it was actually shortened, append a
   * "[...]" marker followed by the CDA work link so readers can continue
   * with the full text on lucascranach.org. Since lido:descriptiveNoteValue
   * is plain-text content (no markup allowed by the schema), the link is
   * emitted as a bare URL. Returns the text unchanged when it fits.
   *
   * @param {string} text
   * @param {number} maxLength
   * @param {string} cdaLink language-specific link to the work in the CDA
   * @returns {string}
   */
  truncateWithCdaLink(text, maxLength, cdaLink) {
    const truncated = this.truncateAtSentenceBoundary(text, maxLength);
    if (!text || truncated.length >= text.length) return truncated;
    return `${truncated} [...] ${cdaLink}`;
  }

  /**
   * Truncate text to at most maxLength characters, cutting only at the end
   * of a sentence (after '.', '!' or '?') so descriptions are never broken
   * off mid-sentence. Falls back to a word boundary if no sentence ending
   * is found within the limit.
   *
   * @param {string} text
   * @param {number} maxLength
   * @returns {string}
   */
  truncateAtSentenceBoundary(text, maxLength) {
    if (!text || text.length <= maxLength) return text;

    const truncated = text.slice(0, maxLength);

    const sentenceEndings = [...truncated.matchAll(/[.!?](?=\s|$)/g)];
    if (sentenceEndings.length > 0) {
      const lastEnding = sentenceEndings[sentenceEndings.length - 1];
      return text.slice(0, lastEnding.index + 1).trim();
    }

    const lastSpace = truncated.lastIndexOf(' ');
    if (lastSpace > 0) {
      return text.slice(0, lastSpace).trim();
    }

    return truncated.trim();
  }

  /**
   * Extract inscriptions up to and including the specified edition.
   * Recognises both the German marker word "Auflage" and its English
   * translation "Edition" (case-insensitive), optionally prefixed with a
   * dash and/or suffixed with a colon (e.g. "Auflage d)", "- Edition a):").
   * @param {string} condition - Condition string (e.g., "I. Zustand; Auflage e)"
   *   or "Only state; edition e)")
   * @param {string} inscription - Inscription string with multiple editions
   * @returns {string} All inscriptions from the beginning up to and including the specified edition
   * @example
   * // condition: "I. Zustand; Auflage e)"
   * // inscription: "Auflage d)\n...\n\nAuflage e)\n...\n\nAuflage g)\n..."
   * // Returns: "Auflage d)\n...\n\nAuflage e)\n..."
   * @example
   * // condition: "Only state; edition e)"
   * // inscription: "Edition d)\n...\n\nEdition e)\n...\n\nEdition g)\n..."
   * // Returns: "Edition d)\n...\n\nEdition e)\n..."
   */
  extractInscriptionsFromEdition(condition, inscription) {
    if (!condition || !inscription) return inscription || '';

    // Extract edition letter from condition (e.g., "e" from "Auflage e)" or "edition e)")
    const conditionMatch = condition.match(/\b(?:Auflage|Edition)\s+([a-z])\)/i);
    if (!conditionMatch) {
      return inscription; // No edition found in condition, return full inscription
    }

    const conditionLetter = conditionMatch[1].toLowerCase();

    // Find all editions in the inscription text (heading lines only, German or English)
    const editionPattern = /^-?\s*(?:Auflage|Edition)\s+([a-z])\)/gim;
    let match;
    let firstExcludedEditionIndex = -1;

    // Search for the first edition that is HIGHER than the condition edition
    // eslint-disable-next-line no-cond-assign
    while ((match = editionPattern.exec(inscription)) !== null) {
      const foundLetter = match[1].toLowerCase();

      // If this edition is after the condition edition alphabetically, mark it for exclusion
      if (foundLetter > conditionLetter) {
        firstExcludedEditionIndex = match.index;
        break;
      }
    }

    // If we found an edition to exclude, cut off everything from that point
    let result = inscription;
    if (firstExcludedEditionIndex !== -1) {
      result = inscription.substring(0, firstExcludedEditionIndex).trim();
    }

    // Remove all "Auflage x)" / "Edition x)" heading lines from the result
    result = result.replace(/^-?\s*(?:Auflage|Edition)\s+[a-z]\)\s*:?\s*\n?/gim, '');

    return result.trim();
  }

  /**
   * Ensure the record is editorially finished and may be exported.
   *
   * Two criteria decide that:
   *
   * 1. There has to be a published work record (Werknormdatensatz). Its inventory
   *    number is copied onto the printed exemplar (Abzug) before formatting and ends
   *    up in the related work set "ist Exemplar von". When the work record is deferred
   *    ("zurückgestellt", its inventory number marked with a leading "==") it is not
   *    published and therefore cannot be resolved, so the exemplar keeps its own
   *    inventory number and none of the information taken from the work record. Such
   *    an exemplar is not finished and must not be exported. Drawings are exempt,
   *    since they have no work record at all.
   * 2. There has to be at least one image. A record without any image is not ready for
   *    publication either.
   *
   * @param {Object} languageData - Data per language code
   * @param {boolean} isDrawing - Whether the record is a drawing
   * @param {string} inventoryNumber - Inventory number of the record itself
   * @throws {Error} If the record must not be exported
   */
  assertIsExportable(languageData, isDrawing, inventoryNumber) {
    const referencedInventoryNumber = languageData.de.inventory_number_referenced;

    if (!isDrawing
      && (!referencedInventoryNumber || referencedInventoryNumber === inventoryNumber)) {
      throw new Error(
        `The record ${inventoryNumber} is not linked to a published work record `
        + '(Werknormdatensatz) and cannot be exported as LIDO.',
      );
    }

    const imageIds = this.extractImageIds(languageData.de.images);

    if (imageIds.length === 0) {
      throw new Error(
        `The record ${inventoryNumber} has no image and cannot be exported as LIDO.`,
      );
    }
  }

  /**
   * Extract all image IDs from images object
   * @param {Object} images - Images object with arbitrary section names
   * @returns {Array<string>} Array of image IDs
   * @example
   * // Returns: ['G_DE_KSVC_I-43-65_Overall', 'G_DE_KSVC_I-43-65_Overall-001']
   */
  extractImageIds(images) {
    const imageIds = [];

    if (!images || typeof images !== 'object') {
      return imageIds;
    }

    // Iterate over all sections (overall, other, or any other name)
    Object.keys(images).forEach((sectionKey) => {
      const section = images[sectionKey];

      // Check if this section has an images array
      if (section && section.images && Array.isArray(section.images)) {
        section.images.forEach((image) => {
          imageIds.push(image.id);
        });
      }
    });

    return imageIds;
  }
}

module.exports = LidoFormatter;
